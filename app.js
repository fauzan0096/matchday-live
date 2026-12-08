(function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   * Sources
   * Cricket comes from ESPN's scoreboard header feed (league -> events),
   * football from the soccer scoreboard feed (events -> competitions).
   * Both are public JSON. No key, nothing to sign up for.
   * ------------------------------------------------------------------ */

  var SOURCES = {
    cricket: 'https://site.web.api.espn.com/apis/v2/scoreboard/header?sport=cricket',
    football: 'https://site.web.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard'
  };

  /* The feeds allow cross-origin reads, but if a network blocks the direct
     request we try a read-only mirror before giving up. */
  var MIRRORS = [
    function (url) { return url; },
    function (url) { return 'https://api.allorigins.win/raw?url=' + encodeURIComponent(url); },
    function (url) { return 'https://corsproxy.io/?url=' + encodeURIComponent(url); }
  ];

  var REFRESH_MS = 45000;
  var TIMEOUT_MS = 13000;
  var STORE_KEY = 'mdl.streams.v1';

  /* Where the rights actually sit. Every link opens the broadcaster. */
  var PLATFORMS = [
    {
      id: 'hotstar', name: 'JioHotstar', tag: 'India',
      href: 'https://www.hotstar.com/in/sports',
      desc: 'India home matches, the IPL and the big football competitions, usually live in India.'
    },
    {
      id: 'sonyliv', name: 'SonyLIV', tag: 'India',
      href: 'https://www.sonyliv.com/sports',
      desc: 'UEFA club competitions and the big European leagues, live in India.'
    },
    {
      id: 'fancode', name: 'FanCode', tag: 'Pass',
      href: 'https://www.fancode.com',
      desc: 'League and tour matches sold as a match pass or a tour pass.'
    },
    {
      id: 'starsports', name: 'Star Sports', tag: 'TV',
      href: 'https://www.starsports.com',
      desc: 'The TV side of Indian cricket and football, with the live schedule on the site.'
    },
    {
      id: 'fifa', name: 'FIFA+', tag: 'Free',
      href: 'https://www.plus.fifa.com',
      desc: 'Free live streams for a handful of FIFA competitions.'
    },
    {
      id: 'sky', name: 'Sky Sports', tag: 'UK',
      href: 'https://www.skysports.com/watch',
      desc: 'UK cricket and football, with a Now or Sky subscription.'
    },
    {
      id: 'espn', name: 'ESPN', tag: 'US',
      href: 'https://www.espn.com/watch',
      desc: 'US streaming for football and more, with a cable sign-in.'
    }
  ];

  /* The channel tiles on the Watch screen: a shortcut to the broadcaster's
     own channel, never a stream of our own. */
  var CHANNELS = [
    { id: 'ss1', name: 'Star Sports 1', sub: 'Cricket · English', sport: 'cricket', mark: 'SS', where: 'hotstar', tag: 'HD' },
    { id: 'ss1h', name: 'Star Sports 1 Hindi', sub: 'Cricket · Hindi', sport: 'cricket', mark: 'SS', where: 'hotstar', tag: 'Hindi' },
    { id: 'ss2', name: 'Star Sports 2', sub: 'Cricket · English', sport: 'cricket', mark: 'SS', where: 'hotstar', tag: 'HD' },
    { id: 'sssel', name: 'Star Sports Select 1', sub: 'Football · HD', sport: 'football', mark: 'SEL', where: 'hotstar', tag: 'HD' },
    { id: 'ten1', name: 'Sony Ten 1', sub: 'Football · HD', sport: 'football', mark: 'TEN', where: 'sonyliv', tag: 'HD' },
    { id: 'ten2', name: 'Sony Ten 2', sub: 'Football · HD', sport: 'football', mark: 'TEN', where: 'sonyliv', tag: 'HD' },
    { id: 'fancode', name: 'FanCode', sub: 'Cricket & football · Pass', sport: 'all', mark: 'FC', where: 'fancode', tag: 'Pass' },
    { id: 'fifaplus', name: 'FIFA+', sub: 'Football · Free', sport: 'football', mark: 'F+', where: 'fifa', tag: 'Free' }
  ];

  var state = {
    tab: 'home',
    matches: [],
    filter: 'all',
    loading: false,
    mirror: 0,
    updated: null,
    error: false,
    partial: false,
    player: null,
    hls: null
  };

  var board = document.getElementById('board');
  var sheet = document.getElementById('sheet');
  var sheetBody = document.getElementById('sheetBody');
  var toastEl = document.getElementById('toast');
  var playerEl = document.getElementById('player');
  var stageEl = document.getElementById('playerStage');
  var playerBodyEl = document.getElementById('playerBody');
  var playerTitleEl = document.getElementById('playerTitle');
  var playerSubEl = document.getElementById('playerSub');
  var playerLiveEl = document.getElementById('playerLive');

  var PLAY_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8.4 5.2v13.6L19.4 12z"/></svg>';

  /* ------------------------------------------------------------------ *
   * Small helpers
   * ------------------------------------------------------------------ */

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function initials(name) {
    var parts = String(name || '?').trim().split(/\s+/).slice(0, 2);
    return parts.map(function (p) { return p.charAt(0); }).join('').toUpperCase() || '?';
  }

  function toTime(iso) {
    var d = new Date(iso);
    return isNaN(d.getTime()) ? 0 : d.getTime();
  }

  function clockTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function dayStart(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  }

  function dayLabel(d) {
    var diff = Math.round((dayStart(d) - dayStart(new Date())) / 86400000);
    if (diff === 0) return 'Today';
    if (diff === 1) return 'Tomorrow';
    if (diff === -1) return 'Yesterday';
    return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' });
  }

  function dayTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return dayLabel(d) + ' · ' + clockTime(iso);
  }

  function shortCricketScore(score) {
    var text = String(score == null ? '' : score).trim();
    if (!text) return '';
    return text.split(' (')[0].replace(/\s+/g, ' ').trim();
  }

  function hostOf(url) {
    var m = String(url || '').match(/^https?:\/\/([^/?#]+)/i);
    return m ? m[1].replace(/^www\./i, '') : 'stream';
  }

  function toast(message) {
    toastEl.textContent = message;
    toastEl.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { toastEl.hidden = true; }, 3800);
  }

  function sportName(sport) {
    return sport === 'cricket' ? 'Cricket' : 'Football';
  }

  /* ------------------------------------------------------------------ *
   * Saved stream links (this device only)
   * ------------------------------------------------------------------ */

  function readStreams() {
    try {
      var raw = window.localStorage.getItem(STORE_KEY);
      var all = raw ? JSON.parse(raw) : {};
      return all && typeof all === 'object' ? all : {};
    } catch (e) {
      return {};
    }
  }

  function getStream(key) {
    var all = readStreams();
    return all[key] || null;
  }

  function saveStream(key, url) {
    var all = readStreams();
    if (url) all[key] = { url: url, at: Date.now() };
    else delete all[key];
    try {
      window.localStorage.setItem(STORE_KEY, JSON.stringify(all));
    } catch (e) {
      toast('This browser would not store the link.');
    }
  }

  function labelForKey(key) {
    if (key.indexOf('c:') === 0) {
      var ch = channelById(key.slice(2));
      return ch ? ch.name : 'Channel';
    }
    if (key.indexOf('m:') === 0) {
      var match = findMatch(key.slice(2));
      return match ? match.home.name + ' vs ' + match.away.name : 'Match stream';
    }
    return key;
  }

  /* ------------------------------------------------------------------ *
   * Fetching
   * ------------------------------------------------------------------ */

  function fetchJSON(url) {
    var order = MIRRORS.map(function (_, i) { return (state.mirror + i) % MIRRORS.length; });

    function attempt(pos) {
      if (pos >= order.length) {
        return Promise.reject(new Error('All sources failed'));
      }
      var index = order[pos];
      var controller = window.AbortController ? new AbortController() : null;
      var timer = setTimeout(function () { if (controller) controller.abort(); }, TIMEOUT_MS);

      return fetch(MIRRORS[index](url), {
        method: 'GET',
        cache: 'no-store',
        signal: controller ? controller.signal : undefined
      }).then(function (response) {
        clearTimeout(timer);
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      }).then(function (data) {
        state.mirror = index;
        return data;
      }).catch(function () {
        clearTimeout(timer);
        return attempt(pos + 1);
      });
    }

    return attempt(0);
  }

  /* ------------------------------------------------------------------ *
   * Normalising both feeds into one match shape
   * ------------------------------------------------------------------ */

  function inWindow(match) {
    if (match.state === 'in') return true;
    var t = toTime(match.start);
    if (!t) return true;
    var now = Date.now();
    if (match.state === 'pre') return t > now - 6 * 3600e3 && t < now + 96 * 3600e3;
    return t > now - 48 * 3600e3 && t < now + 6 * 3600e3;
  }

  function eventLink(event) {
    if (event.link) return event.link;
    var links = event.links || [];
    for (var i = 0; i < links.length; i++) {
      var rel = links[i].rel || [];
      if (rel.indexOf('summary') > -1 || rel.indexOf('scorecard') > -1) return links[i].href;
    }
    return '';
  }

  function normalizeCricket(json) {
    var out = [];
    var seen = {};
    var sports = (json && json.sports) || [];

    sports.forEach(function (sport) {
      (sport.leagues || []).forEach(function (league) {
        (league.events || []).forEach(function (event) {
          if (!event || !event.id || seen['c' + event.id]) return;
          seen['c' + event.id] = true;

          var full = event.fullStatus || {};
          var raw = String(event.status || (full.type && full.type.state) || 'pre').toLowerCase();
          var competitors = event.competitors || [];
          var home = competitors.filter(function (c) { return c.homeAway === 'home'; })[0] || competitors[0] || {};
          var away = competitors.filter(function (c) { return c.homeAway === 'away'; })[0] || competitors[1] || {};
          var matchClock = full.displayClock && full.displayClock !== "0'" ? full.displayClock : '';

          out.push({
            id: 'c' + event.id,
            sport: 'cricket',
            league: league.abbreviation || league.shortName || league.name || 'Cricket',
            state: raw === 'in' ? 'in' : raw === 'post' ? 'post' : 'pre',
            clock: matchClock,
            statusText: (full.type && full.type.description) || event.summary || '',
            note: full.longSummary || full.summary || event.summary || '',
            start: event.date,
            venue: event.location || '',
            link: eventLink(event),
            home: {
              name: home.displayName || home.name || 'Home',
              score: shortCricketScore(home.score),
              logo: home.logo || '',
              winner: !!home.winner
            },
            away: {
              name: away.displayName || away.name || 'Away',
              score: shortCricketScore(away.score),
              logo: away.logo || '',
              winner: !!away.winner
            }
          });
        });
      });
    });

    return out;
  }

  function normalizeFootball(json) {
    var out = [];

    ((json && json.events) || []).forEach(function (event) {
      var competition = (event.competitions || [])[0] || {};
      var status = competition.status || event.status || {};
      var type = status.type || {};
      var raw = String(type.state || 'pre');
      var competitors = competition.competitors || [];
      var home = competitors.filter(function (c) { return c.homeAway === 'home'; })[0] || competitors[0] || {};
      var away = competitors.filter(function (c) { return c.homeAway === 'away'; })[0] || competitors[1] || {};
      var league = String(competition.altGameNote || '').split(',')[0].trim()
        || (event.season && event.season.slug)
        || 'Football';

      out.push({
        id: 'f' + event.id,
        sport: 'football',
        league: league,
        state: raw === 'in' ? 'in' : raw === 'post' ? 'post' : 'pre',
        clock: status.displayClock || '',
        statusText: type.description || '',
        note: type.description || '',
        start: competition.date || event.date,
        venue: (competition.venue && (competition.venue.fullName || competition.venue.displayName)) || '',
        link: 'https://www.espn.com/soccer/match/_/gameId/' + event.id,
        home: {
          name: (home.team && home.team.displayName) || 'Home',
          score: String(home.score == null ? '' : home.score),
          logo: (home.team && home.team.logo) || '',
          winner: !!home.winner
        },
        away: {
          name: (away.team && away.team.displayName) || 'Away',
          score: String(away.score == null ? '' : away.score),
          logo: (away.team && away.team.logo) || '',
          winner: !!away.winner
        }
      });
    });

    return out;
  }

  /* ------------------------------------------------------------------ *
   * Loading
   * ------------------------------------------------------------------ */

  function load(manual) {
    if (state.loading) return;
    state.loading = true;
    state.error = false;
    state.partial = false;
    document.getElementById('refreshBtn').classList.add('is-busy');
    render();

    Promise.allSettled([
      fetchJSON(SOURCES.cricket),
      fetchJSON(SOURCES.football)
    ]).then(function (results) {
      var matches = [];
      var ok = 0;

      if (results[0].status === 'fulfilled') {
        ok++;
        matches = matches.concat(normalizeCricket(results[0].value));
      }
      if (results[1].status === 'fulfilled') {
        ok++;
        matches = matches.concat(normalizeFootball(results[1].value));
      }

      matches = matches.filter(inWindow);

      if (ok === 0) {
        state.error = true;
      } else {
        state.matches = matches;
        state.updated = new Date();
        state.partial = ok === 1;
      }

      state.loading = false;
      document.getElementById('refreshBtn').classList.remove('is-busy');
      render();

      if (manual && state.error) {
        toast('Scores could not be loaded. Check the connection and try again.');
      } else if (manual && state.partial) {
        toast('One sport could not be reached — showing what loaded.');
      }
    });
  }

  /* ------------------------------------------------------------------ *
   * Lookups
   * ------------------------------------------------------------------ */

  function findMatch(id) {
    return state.matches.filter(function (m) { return m.id === id; })[0] || null;
  }

  function channelById(id) {
    return CHANNELS.filter(function (c) { return c.id === id; })[0] || null;
  }

  function platformById(id) {
    return PLATFORMS.filter(function (p) { return p.id === id; })[0] || null;
  }

  function isLive(m) { return m.state === 'in'; }
  function isUpcoming(m) { return m.state === 'pre'; }
  function isResult(m) { return m.state === 'post'; }
  function byStart(a, b) { return toTime(a.start) - toTime(b.start); }
  function byStartDesc(a, b) { return toTime(b.start) - toTime(a.start); }

  function filteredMatches() {
    return state.matches.filter(function (m) {
      return state.filter === 'all' || m.sport === state.filter;
    });
  }

  /* Which broadcasters carry a match, from the league text. A hint, not a
     guarantee — rights move every season, and the platform says so. */
  function broadcastersFor(match) {
    var text = (match.league + ' ' + (match.note || '') + ' ' + (match.statusText || '')).toLowerCase();
    var ids = [];
    function add(id) { if (ids.indexOf(id) === -1) ids.push(id); }

    if (match.sport === 'cricket') {
      add('hotstar');
      add('starsports');
      if (/ipl|t20|odi|test|india|bbl|psl|cpl|ilt20|county/.test(text)) add('fancode');
    } else if (/fifa|world cup|confederations/.test(text)) {
      add('fifa');
      add('hotstar');
    } else if (/uefa|champions league|europa|conference/.test(text)) {
      add('sonyliv');
      add('hotstar');
      add('fancode');
    } else if (/premier league|epl|fa cup|carabao|efl/.test(text)) {
      add('hotstar');
      add('starsports');
      add('sky');
    } else {
      add('hotstar');
      add('fancode');
      if (/la liga|serie a|bundesliga|ligue 1/.test(text)) add('sonyliv');
    }

    return ids.map(platformById).filter(Boolean).slice(0, 4);
  }

  function platformsForChannel(player) {
    var one = player.where ? platformById(player.where) : null;
    return one ? [one] : PLATFORMS.slice(0, 3);
  }

  /* ------------------------------------------------------------------ *
   * Rendering: shared bits
   * ------------------------------------------------------------------ */

  function sportIcon(sport) {
    if (sport === 'cricket') {
      return '<svg class="sport-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">' +
        '<path d="M5.5 18.5 14 10"></path><circle cx="6.6" cy="17.4" r="1.9"></circle></svg>';
    }
    return '<svg class="sport-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">' +
      '<circle cx="12" cy="12" r="8.4"></circle><path d="M12 8.1l3.3 2.4-1.3 3.8h-4l-1.3-3.8z"></path></svg>';
  }

  function badgeOf(team, imgClass, fallbackClass) {
    if (team.logo) {
      return '<img class="' + imgClass + '" src="' + esc(team.logo) + '" alt="" loading="lazy" ' +
        'onerror="this.style.display=\'none\';this.nextElementSibling.style.display=\'grid\';">' +
        '<span class="' + fallbackClass + '" style="display:none">' + esc(initials(team.name)) + '</span>';
    }
    return '<span class="' + fallbackClass + '">' + esc(initials(team.name)) + '</span>';
  }

  function teamRow(team, stateOfMatch) {
    var cls = 'team';
    if (stateOfMatch === 'post') cls += team.winner ? ' is-winner' : ' is-loser';
    return '<div class="' + cls + '">' + badgeOf(team, 'logo', 'logo-fallback') +
      '<span class="team-name">' + esc(team.name) + '</span>' +
      '<span class="team-score">' + esc(team.score || '—') + '</span></div>';
  }

  function statusPill(match) {
    if (match.state === 'in') {
      var label = match.sport === 'cricket' ? (match.statusText || 'Live') : (match.clock || 'Live');
      return '<span class="state in"><span class="mini-dot"></span>' + esc(label) + '</span>';
    }
    if (match.state === 'pre') return '<span class="state">Soon</span>';
    return '<span class="state">Result</span>';
  }

  function noteLine(match) {
    if (match.state === 'pre') {
      return (match.sport === 'cricket' ? 'Starts ' : 'Kick-off ') + dayTime(match.start);
    }
    if (match.state === 'in') {
      return match.sport === 'cricket'
        ? (match.note || match.statusText || 'Live')
        : ([match.statusText, match.clock].filter(Boolean).join(' · ') || 'Live');
    }
    return match.note || match.statusText || 'Finished';
  }

  function statusRow() {
    var live = state.matches.filter(isLive).length;
    var text = live ? live + (live === 1 ? ' match live' : ' matches live') : 'No live match right now';
    var updated = state.loading
      ? 'Updating…'
      : state.updated
        ? 'Updated ' + state.updated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : '';

    return '<div class="status-row">' +
      '<span class="live-pill' + (live ? '' : ' idle') + '"><span class="dot"></span>' + esc(text) + '</span>' +
      '<span class="updated">' + esc(updated) + '</span>' +
      '</div>';
  }

  function chips() {
    var items = [['all', 'All sports'], ['cricket', 'Cricket'], ['football', 'Football']];
    return '<div class="chips">' + items.map(function (item) {
      return '<button class="chip' + (state.filter === item[0] ? ' is-active' : '') + '" type="button" data-filter="' +
        item[0] + '">' + item[1] + '</button>';
    }).join('') + '</div>';
  }

  function sectionTitle(title, count, linkTab, liveStyle) {
    if (!count) return '';
    return '<h2 class="section-title' + (liveStyle ? ' live' : '') + '">' + esc(title) +
      '<span class="count">' + count + '</span>' +
      (linkTab ? '<button class="see-all" type="button" data-tab-link="' + esc(linkTab) + '">See all</button>' : '') +
      '</h2>';
  }

  function emptyBlock(title, body, withRetry) {
    return '<div class="empty"><strong>' + esc(title) + '</strong>' + esc(body) +
      (withRetry ? '<br><button class="retry" type="button" data-retry="1">Try again</button>' : '') +
      '</div>';
  }

  /* ------------------------------------------------------------------ *
   * Rendering: cards
   * ------------------------------------------------------------------ */

  function heroCard(match) {
    var live = match.state === 'in';
    return '<button class="hero ' + match.sport + '" type="button" data-id="' + esc(match.id) + '">' +
      '<span class="hero-top">' +
        '<span class="hero-league">' + sportIcon(match.sport) + esc(match.league) + '</span>' +
        '<span class="live-tag"><span class="dot"></span>' + (live ? 'Live' : 'Watch') + '</span>' +
      '</span>' +
      '<span class="hero-teams">' +
        '<span class="hs-team">' + badgeOf(match.home, 'hs-logo', 'hs-fallback') +
          '<span class="hs-name">' + esc(match.home.name) + '</span>' +
          '<span class="hs-score">' + esc(match.home.score || '—') + '</span></span>' +
        '<span class="hs-team">' + badgeOf(match.away, 'hs-logo', 'hs-fallback') +
          '<span class="hs-name">' + esc(match.away.name) + '</span>' +
          '<span class="hs-score">' + esc(match.away.score || '—') + '</span></span>' +
      '</span>' +
      '<span class="hero-foot">' +
        '<span class="hero-note">' + esc(noteLine(match)) + '</span>' +
        '<span class="hero-cta">' + PLAY_SVG + 'Watch</span>' +
      '</span>' +
    '</button>';
  }

  function card(match) {
    return '<button class="match' + (match.state === 'in' ? ' is-live' : '') + '" type="button" data-id="' +
      esc(match.id) + '" aria-label="' + esc(match.home.name + ' versus ' + match.away.name) + '">' +
      '<div class="match-top">' +
        '<span class="league ' + match.sport + '">' + sportIcon(match.sport) + esc(match.league) + '</span>' +
        statusPill(match) +
      '</div>' +
      teamRow(match.home, match.state) +
      teamRow(match.away, match.state) +
      '<p class="note"><span>' + esc(noteLine(match)) + '</span><span class="chev">›</span></p>' +
    '</button>';
  }

  function watchStrip() {
    var live = state.matches.filter(isLive).length;
    return '<button class="watch-strip" type="button" data-tab-link="watch">' +
      '<span class="ws-ico">' + PLAY_SVG + '</span>' +
      '<span class="ws-text">' +
        '<span class="ws-title">Channels &amp; streams</span>' +
        '<span class="ws-sub">' + esc(live
          ? live + (live === 1 ? ' match live' : ' matches live') + ' — open the watch screen'
          : 'Pick a channel and add your stream link') + '</span>' +
      '</span>' +
      '<span class="ws-go">›</span>' +
    '</button>';
  }

  function channelTile(channel) {
    var saved = getStream('c:' + channel.id);
    return '<button class="ch ' + (channel.sport === 'all' ? 'mixed' : channel.sport) + '" type="button" data-channel="' +
      esc(channel.id) + '" aria-label="' + esc(channel.name) + '">' +
      '<span class="ch-art">' +
        '<span class="ch-tag' + (saved ? ' linked' : '') + '">' + esc(saved ? 'Linked' : channel.tag) + '</span>' +
        '<span class="ch-mark">' + esc(channel.mark) + '</span>' +
        '<span class="ch-play">' + PLAY_SVG + '</span>' +
      '</span>' +
      '<span class="ch-body">' +
        '<span class="ch-name">' + esc(channel.name) + '</span>' +
        '<span class="ch-sub">' + esc(channel.sub) + '</span>' +
      '</span>' +
    '</button>';
  }

  function streamRow(match) {
    return '<button class="stream-row" type="button" data-id="' + esc(match.id) + '">' +
      '<span class="sr-left">' +
        '<span class="sr-live"><span class="dot"></span>Live</span>' +
        '<span class="sr-name">' + esc(match.home.name + ' vs ' + match.away.name) + '</span>' +
        '<span class="sr-note">' + esc(match.league + ' · ' + noteLine(match)) + '</span>' +
      '</span>' +
      '<span class="sr-play">' + PLAY_SVG + '</span>' +
    '</button>';
  }

  /* ------------------------------------------------------------------ *
   * Rendering: tabs
   * ------------------------------------------------------------------ */

  function renderHome() {
    var list = filteredMatches();
    var live = list.filter(isLive);
    var soon = list.filter(isUpcoming).sort(byStart);
    var done = list.filter(isResult).sort(byStartDesc);

    var html = statusRow() + chips();

    if (live.length) {
      html += heroCard(live[0]);
      var restLive = live.slice(1);
      html += sectionTitle('Live now', restLive.length, 'watch', true) + restLive.map(card).join('');
    } else {
      html += '<div class="empty" style="margin-bottom:4px"><strong>No live match right now</strong>' +
        (soon[0]
          ? 'Next up: ' + esc(soon[0].home.name + ' vs ' + soon[0].away.name) + ' · ' + esc(dayTime(soon[0].start))
          : 'Check the schedule for the next match.') +
        '</div>';
    }

    html += watchStrip();
    html += sectionTitle('Starting soon', soon.length, 'schedule') + soon.slice(0, 3).map(card).join('');
    html += sectionTitle('Latest results', done.length, 'schedule') + done.slice(0, 3).map(card).join('');

    return html;
  }

  function renderWatch() {
    var live = filteredMatches().filter(isLive);
    var html = statusRow();
    html += sectionTitle('Live channels', CHANNELS.length);
    html += '<div class="channels">' + CHANNELS.map(channelTile).join('') + '</div>';

    if (live.length) {
      html += sectionTitle('Match streams', live.length, null, true);
      html += live.map(streamRow).join('');
    } else {
      html += '<h2 class="section-title">Match streams</h2>';
      html += emptyBlock('No match live right now', 'A live match appears here the moment it starts. The channels above still open, and you can add a stream link to any of them.');
    }

    html += '<p class="tiny" style="margin-top:16px">A tile is a shortcut to that channel on its own platform. The player opens as soon as you add a stream link to it, and the link stays on this device.</p>';
    return html;
  }

  function renderSchedule() {
    var list = filteredMatches();
    var soon = list.filter(isUpcoming).sort(byStart);
    var done = list.filter(isResult).sort(byStartDesc);

    var html = statusRow() + chips();

    if (!soon.length && !done.length) {
      html += emptyBlock(
        'Nothing in the next few days',
        'No ' + (state.filter === 'all' ? 'cricket or football' : state.filter) + ' match in the window. Refresh a little later.',
        true
      );
      return html;
    }

    var groups = groupByDay(soon);
    groups.forEach(function (group) {
      html += '<h3 class="day-head">' + esc(group.label) + '<span>' + group.list.length + '</span></h3>';
      html += group.list.map(card).join('');
    });

    if (done.length) {
      html += sectionTitle('Results', done.length);
      html += done.slice(0, 12).map(card).join('');
    }

    return html;
  }

  function renderGuide() {
    var saved = readStreams();
    var keys = Object.keys(saved).sort(function (a, b) { return (saved[b].at || 0) - (saved[a].at || 0); });
    var html = '';

    html += sectionTitle('Where to watch', PLATFORMS.length);
    html += '<div class="platforms">' + PLATFORMS.map(function (platform) {
      return '<a class="platform" href="' + esc(platform.href) + '" target="_blank" rel="noopener">' +
        '<span class="p-top"><span class="p-name">' + esc(platform.name) + '</span>' +
        '<span class="p-go">' + esc(platform.tag) + ' ›</span></span>' +
        '<span class="p-desc">' + esc(platform.desc) + '</span></a>';
    }).join('') + '</div>';

    html += sectionTitle('Your streams', keys.length);
    if (keys.length) {
      html += keys.map(function (key) {
        var item = saved[key];
        var url = String(item.url || '');
        return '<div class="saved-box">' +
          '<div class="saved-top"><span class="saved-host">' + esc(labelForKey(key)) + '</span>' +
          '<button class="link-btn" type="button" data-unlink="' + esc(key) + '">Remove</button></div>' +
          '<p class="saved-url">' + esc(hostOf(url)) + ' · ' + esc(url.length > 54 ? url.slice(0, 54) + '…' : url) + '</p>' +
        '</div>';
      }).join('');
    } else {
      html += emptyBlock('No stream link saved yet', 'Open a channel on the Watch tab, then paste the stream link your provider gives you. It is kept on this device only.');
    }

    var steps = [
      ['Follow the score', 'Home lists every live, upcoming and finished cricket and football match. Scores refresh every 45 seconds.'],
      ['Pick the channel', 'Watch holds a tile for each channel, and the match you want to open right now.'],
      ['Add your link', 'Paste the .m3u8, .mp4 or YouTube live link your provider gives you. The player plays it inside the app.'],
      ['No link? Go direct', 'Every screen also opens the official platform, where the rights for that match actually sit.']
    ];

    html += sectionTitle('How this works', steps.length);
    html += steps.map(function (step, i) {
      return '<div class="step"><span class="step-num">' + (i + 1) + '</span>' +
        '<span class="step-body"><strong>' + esc(step[0]) + '</strong><span>' + esc(step[1]) + '</span></span></div>';
    }).join('');

    html += '<p class="tiny" style="margin-top:14px">This app does not host or relay any broadcast. Links you add are played by your own device straight from their source, and the channels listed are the broadcasters\' own.</p>';
    return html;
  }

  function groupByDay(list) {
    var out = [];
    var index = {};

    list.forEach(function (match) {
      var d = new Date(match.start);
      if (isNaN(d.getTime())) return;
      var key = String(dayStart(d));
      if (!(key in index)) {
        index[key] = out.length;
        out.push({ label: dayLabel(d), list: [] });
      }
      out[index[key]].list.push(match);
    });

    return out;
  }

  function render() {
    if (state.loading && !state.matches.length) {
      board.innerHTML = new Array(4).fill('<div class="skeleton"></div>').join('');
      return;
    }

    if (state.error && !state.matches.length) {
      board.innerHTML = statusRow() + chips() + emptyBlock(
        'Scores are not loading',
        'The score feed did not answer. Check the connection, then try again.',
        true
      );
      return;
    }

    if (state.tab === 'watch') board.innerHTML = renderWatch();
    else if (state.tab === 'schedule') board.innerHTML = renderSchedule();
    else if (state.tab === 'guide') board.innerHTML = renderGuide();
    else board.innerHTML = renderHome();
  }

  function setTab(tab) {
    state.tab = tab;
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (el) {
      el.classList.toggle('is-active', el.getAttribute('data-tab') === tab);
    });
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ------------------------------------------------------------------ *
   * Sheets
   * ------------------------------------------------------------------ */

  function openSheet(html) {
    sheetBody.innerHTML = html;
    sheet.hidden = false;
    document.body.classList.add('locked');
  }

  function closeSheet() {
    sheet.hidden = true;
    sheetBody.innerHTML = '';
    if (playerEl.hidden) document.body.classList.remove('locked');
  }

  function openMatch(id) {
    var match = findMatch(id);
    if (!match) return;

    var sub = sportName(match.sport) +
      (match.league ? ' · ' + match.league : '') +
      (match.state === 'pre' ? ' · ' + dayTime(match.start) : '');

    var html =
      '<h2>' + esc(match.home.name + ' vs ' + match.away.name) + '</h2>' +
      '<p class="sub">' + esc(sub) + '</p>' +
      '<div class="status-box' + (match.state === 'in' ? '' : ' done') + '">' + esc(noteLine(match)) + '</div>' +
      '<div class="detail-rows">' + teamRow(match.home, match.state) + teamRow(match.away, match.state) + '</div>' +
      (match.venue ? '<p class="tiny" style="margin-bottom:16px">Venue: ' + esc(match.venue) + '</p>' : '') +
      '<div class="actions">' +
        '<button class="btn primary" type="button" data-watch="' + esc(match.id) + '">' + PLAY_SVG + ' Watch this match</button>' +
        (match.link ? '<a class="btn" href="' + esc(match.link) + '" target="_blank" rel="noopener">Open the full scoreboard</a>' : '') +
      '</div>' +
      '<p class="tiny" style="margin-top:14px">Scores refresh every 45 seconds. The player opens with the broadcaster links, and plays a stream link you add yourself.</p>';

    openSheet(html);
  }

  /* ------------------------------------------------------------------ *
   * Player
   * ------------------------------------------------------------------ */

  var nativeHls = (function () {
    try {
      return document.createElement('video').canPlayType('application/vnd.apple.mpegurl') !== '';
    } catch (e) {
      return false;
    }
  })();

  function streamKind(url) {
    if (/youtu\.be\/|youtube\.com/i.test(url)) return 'youtube';
    if (/\.m3u8(\?|#|$)/i.test(url)) return 'hls';
    if (/\.(mp4|m4v|webm|ogv|ogg|mov)(\?|#|$)/i.test(url)) return 'file';
    return 'iframe';
  }

  function youtubeId(url) {
    var m = url.match(/[?&]v=([A-Za-z0-9_-]{6,})/) ||
      url.match(/youtu\.be\/([A-Za-z0-9_-]{6,})/) ||
      url.match(/youtube\.com\/(?:live|embed|shorts)\/([A-Za-z0-9_-]{6,})/);
    return m ? m[1] : '';
  }

  function makeFrame(url) {
    var frame = document.createElement('iframe');
    frame.src = url;
    frame.setAttribute('allow', 'autoplay; fullscreen; encrypted-media; picture-in-picture');
    frame.setAttribute('allowfullscreen', '');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    return frame;
  }

  function streamError(holder, text) {
    var old = holder.querySelector('.stage-error');
    if (old) old.parentNode.removeChild(old);
    var p = document.createElement('p');
    p.className = 'stage-error';
    p.textContent = text;
    holder.appendChild(p);
  }

  function loadHls(done) {
    if (window.Hls) return done(window.Hls);

    var script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js';
    script.onload = function () { done(window.Hls || null); };
    script.onerror = function () { done(null); };
    document.head.appendChild(script);
  }

  function mountStream(holder, url) {
    var kind = streamKind(url);
    holder.innerHTML = '';

    if (kind === 'youtube') {
      var id = youtubeId(url);
      if (!id) {
        streamError(holder, 'That YouTube link has no video in it.');
        return;
      }
      holder.appendChild(makeFrame('https://www.youtube.com/embed/' + id + '?autoplay=1&playsinline=1&rel=0'));
      return;
    }

    if (kind === 'iframe') {
      holder.appendChild(makeFrame(url));
      return;
    }

    var video = document.createElement('video');
    video.className = 'stream-video';
    video.controls = true;
    video.autoplay = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.addEventListener('error', function () {
      streamError(holder, 'This stream did not start. The link may be offline, or it may need a login.');
    });
    holder.appendChild(video);

    if (kind === 'hls' && !nativeHls) {
      loadHls(function (Hls) {
        if (!Hls || !Hls.isSupported()) {
          video.src = url;
          return;
        }
        var hls = new Hls({ lowLatencyMode: true, backBufferLength: 30 });
        hls.loadSource(url);
        hls.attachMedia(video);
        hls.on(Hls.Events.ERROR, function (event, data) {
          if (data && data.fatal) {
            streamError(holder, 'The stream did not load. It may be offline, or it may need a different link.');
          }
        });
        state.hls = hls;
      });
      return;
    }

    video.src = url;
  }

  function destroyStream() {
    if (state.hls) {
      try { state.hls.destroy(); } catch (e) { /* already gone */ }
      state.hls = null;
    }
    stageEl.innerHTML = '';
  }

  function playerForMatch(match) {
    var sub = sportName(match.sport) + (match.league ? ' · ' + match.league : '') +
      (match.state === 'in' ? ' · ' + noteLine(match) : ' · ' + dayTime(match.start));
    return {
      key: 'm:' + match.id,
      title: match.home.name + ' vs ' + match.away.name,
      sub: sub,
      sport: match.sport,
      mark: initials(match.league),
      live: match.state === 'in',
      match: match
    };
  }

  function openPlayer(player) {
    state.player = player;
    playerEl.hidden = false;
    playerEl.scrollTop = 0;
    document.body.classList.add('locked');
    renderPlayer();
  }

  function closePlayer() {
    state.player = null;
    destroyStream();
    playerEl.hidden = true;
    if (sheet.hidden) document.body.classList.remove('locked');
  }

  function playerBodyHtml(player, saved) {
    var html = '';

    if (player.match) {
      html += '<div class="p-score">' +
        '<div class="p-row"><span class="p-team">' + esc(player.match.home.name) + '</span>' +
          '<span class="p-num">' + esc(player.match.home.score || '—') + '</span></div>' +
        '<div class="p-row"><span class="p-team">' + esc(player.match.away.name) + '</span>' +
          '<span class="p-num">' + esc(player.match.away.score || '—') + '</span></div>' +
      '</div>' +
      '<p class="p-note">' + esc(noteLine(player.match)) + '</p>';
    }

    var links = player.match ? broadcastersFor(player.match) : platformsForChannel(player);
    html += '<h3 class="pb-title">Official broadcast</h3>';
    html += '<div class="src-list">' + links.map(function (platform) {
      return '<a class="src" href="' + esc(platform.href) + '" target="_blank" rel="noopener">' +
        '<span class="s-main"><span class="s-name">' + esc(platform.name) + '</span>' +
        '<span class="s-desc">' + esc(platform.desc) + '</span></span>' +
        '<span class="s-go">' + esc(platform.tag) + '</span></a>';
    }).join('') + '</div>';

    html += '<h3 class="pb-title">Your stream</h3>';

    if (saved) {
      var url = String(saved.url || '');
      html += '<div class="saved-box">' +
        '<div class="saved-top"><span class="saved-host">Playing · ' + esc(hostOf(url)) + '</span>' +
        '<button class="link-btn" type="button" data-unlink="' + esc(player.key) + '">Remove</button></div>' +
        '<p class="saved-url">' + esc(url.length > 64 ? url.slice(0, 64) + '…' : url) + '</p></div>';
    }

    html += '<form class="stream-form" id="streamForm" autocomplete="off">' +
      '<input class="stream-input" id="streamInput" type="url" inputmode="url" autocapitalize="off" ' +
      'spellcheck="false" placeholder="Paste an .m3u8, .mp4 or YouTube live link">' +
      '<button class="stream-save" type="submit">' + (saved ? 'Replace' : 'Play') + '</button>' +
    '</form>' +
    '<p class="tiny">Kept on this device only, and played by your own browser. If the link is offline, or it needs a login, the player says so instead of staying black.</p>';

    if (player.match) {
      html += '<button class="btn" type="button" data-scorecard="' + esc(player.match.id) + '" style="margin-top:12px">Full scorecard</button>';
    }

    return html;
  }

  function renderPlayer() {
    var player = state.player;
    if (!player) return;

    playerTitleEl.textContent = player.title;
    playerSubEl.textContent = player.sub || '';
    playerLiveEl.hidden = !player.live;

    var saved = getStream(player.key);
    destroyStream();

    if (saved) {
      stageEl.innerHTML = '<div class="stream-holder" id="streamHolder"></div>';
      var holder = document.getElementById('streamHolder');
      if (holder) mountStream(holder, String(saved.url || ''));
    } else {
      var target = player.match ? (broadcastersFor(player.match)[0] || PLATFORMS[0]) : platformsForChannel(player)[0];
      stageEl.innerHTML = '<div class="stage-empty">' +
        '<span class="se-mark">' + esc(player.mark || initials(player.title)) + '</span>' +
        '<strong>No video linked yet</strong>' +
        '<p>Add the stream link your provider gives you, or watch this match on ' +
        esc(target ? target.name : 'the official platform') + '.</p>' +
        '<div class="se-actions">' +
          '<button class="btn primary" type="button" data-add-stream="1">' + PLAY_SVG + ' Add a stream link</button>' +
          (target ? '<a class="btn" href="' + esc(target.href) + '" target="_blank" rel="noopener">Open ' + esc(target.name) + '</a>' : '') +
        '</div>' +
      '</div>';
    }

    playerBodyEl.innerHTML = playerBodyHtml(player, saved);
  }

  function unlink(key) {
    saveStream(key, null);
    toast('Stream link removed.');
    if (state.player && state.player.key === key) renderPlayer();
    render();
  }

  /* ------------------------------------------------------------------ *
   * Wiring
   * ------------------------------------------------------------------ */

  document.getElementById('tabbar').addEventListener('click', function (event) {
    var tab = event.target.closest('.tab');
    if (!tab) return;
    setTab(tab.getAttribute('data-tab'));
  });

  document.getElementById('refreshBtn').addEventListener('click', function () { load(true); });

  document.getElementById('playerBack').addEventListener('click', closePlayer);

  board.addEventListener('click', function (event) {
    var target = event.target;
    if (!target.closest) return;

    if (target.closest('[data-retry]')) { load(true); return; }

    var filter = target.closest('[data-filter]');
    if (filter) {
      state.filter = filter.getAttribute('data-filter');
      render();
      return;
    }

    var tabLink = target.closest('[data-tab-link]');
    if (tabLink) {
      setTab(tabLink.getAttribute('data-tab-link'));
      return;
    }

    var channel = target.closest('[data-channel]');
    if (channel) {
      var ch = channelById(channel.getAttribute('data-channel'));
      if (!ch) return;
      openPlayer({
        key: 'c:' + ch.id,
        title: ch.name,
        sub: ch.sub + ' · ' + (platformById(ch.where) ? platformById(ch.where).name : 'Broadcaster'),
        sport: ch.sport === 'all' ? 'football' : ch.sport,
        mark: ch.mark,
        live: false,
        where: ch.where
      });
      return;
    }

    var unlinkBtn = target.closest('[data-unlink]');
    if (unlinkBtn) {
      unlink(unlinkBtn.getAttribute('data-unlink'));
      return;
    }

    var item = target.closest('[data-id]');
    if (item) {
      var match = findMatch(item.getAttribute('data-id'));
      if (!match) return;
      if (match.state === 'in') openPlayer(playerForMatch(match));
      else openMatch(match.id);
    }
  });

  sheet.addEventListener('click', function (event) {
    if (event.target.closest('[data-close]')) { closeSheet(); return; }

    var watch = event.target.closest('[data-watch]');
    if (watch) {
      var match = findMatch(watch.getAttribute('data-watch'));
      closeSheet();
      if (match) openPlayer(playerForMatch(match));
      return;
    }

    var link = event.target.closest('a');
    if (link) closeSheet();
  });

  playerBodyEl.addEventListener('submit', function (event) {
    var form = event.target.closest('#streamForm');
    if (!form || !state.player) return;
    event.preventDefault();

    var input = document.getElementById('streamInput');
    var url = (input && input.value ? input.value : '').trim();

    if (!/^https?:\/\/\S+$/i.test(url)) {
      toast('Paste a full link that starts with https://');
      return;
    }

    saveStream(state.player.key, url);
    toast('Stream link saved on this device.');
    renderPlayer();
    render();
  });

  playerEl.addEventListener('click', function (event) {
    var target = event.target;
    if (!target.closest) return;

    if (target.closest('[data-add-stream]')) {
      var input = document.getElementById('streamInput');
      if (input) {
        input.scrollIntoView({ behavior: 'smooth', block: 'center' });
        input.focus();
      }
      return;
    }

    var unlinkBtn = target.closest('[data-unlink]');
    if (unlinkBtn) { unlink(unlinkBtn.getAttribute('data-unlink')); return; }

    var scorecard = target.closest('[data-scorecard]');
    if (scorecard) openMatch(scorecard.getAttribute('data-scorecard'));
  });

  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    if (!sheet.hidden) closeSheet();
    else if (!playerEl.hidden) closePlayer();
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden || !state.updated) return;
    if (Date.now() - state.updated.getTime() > 60000) load(false);
  });

  load(false);
  setInterval(function () {
    if (!document.hidden) load(false);
  }, REFRESH_MS);
})();
