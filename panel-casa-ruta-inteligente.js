/* Panel Casa Atardecer: read-only smart Hermes route recommendation. */
(function () {
  'use strict';

  var CONFIG = {
    safetyMarginMinutes: 3,
    significantRainMmPer15Min: 0.5,
    refreshMs: 30000,
    requestCacheMs: 20000,
    rainMaxAgeMs: 20 * 60 * 1000,
    weatherUrl: 'https://api.open-meteo.com/v1/forecast?latitude=51.44&longitude=5.50&minutely_15=precipitation&forecast_minutely_15=8&timezone=Europe%2FAmsterdam'
  };
  var routes = [
    { stop: 'churchilllaan', name: 'Churchilllaan', mode: '🚶 A pie', minutes: 10, direction: 'Eindhoven Station', lines: ['323', '404'], origin: 'home' },
    { stop: 'woensxl', name: 'WoensXL', mode: '🚲 En bicicleta', minutes: 12, direction: 'Airport', lines: ['400'], origin: 'home' },
    { stop: 'bic', name: 'BIC', mode: '🚶 A pie desde la oficina', minutes: 10, direction: 'Eindhoven Station', lines: ['400'], origin: 'office' }
  ];
  var state = { rain: null, rainAt: 0, departures: {}, errors: {}, weatherError: false, lastUpdate: 0 };
  var origin = 'home';
  var requestCache = Object.create(null);
  var refreshPending = false;

  function node(tag, className, text) {
    var result = document.createElement(tag);
    if (className) result.className = className;
    if (text !== undefined) result.textContent = text;
    return result;
  }

  // Coalesce duplicate route-module requests and briefly reuse their responses.
  function getJson(url) {
    var now = Date.now(), cached = requestCache[url];
    if (cached && cached.promise) return cached.promise.then(function (data) { return data; });
    if (cached && now - cached.at < CONFIG.requestCacheMs) return Promise.resolve(cached.data);
    var entry = { at: now, promise: null, data: null };
    entry.promise = fetch(url, { cache: 'no-store', headers: { Accept: 'application/json' } })
      .then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then(function (data) {
        entry.data = data;
        entry.at = Date.now();
        entry.promise = null;
        return data;
      }, function (error) {
        delete requestCache[url];
        throw error;
      });
    requestCache[url] = entry;
    return entry.promise;
  }

  function readDepartures(route) {
    var url = 'https://panel-casa.alinageorgia1993.workers.dev/api/hermes?stop=' + encodeURIComponent(route.stop);
    return getJson(url).then(function (payload) {
      var results = payload && payload.results;
      var deps = Array.isArray(results) && results[0] && results[0].departures;
      if (!Array.isArray(deps)) throw new Error('Hermes departures unavailable');
      var now = Date.now() / 1000, list = [];
      deps.forEach(function (item) {
        var trip = item.tripdata || {}, tripRoute = trip.route || {};
        var line = String(tripRoute.route_short_name || '');
        var direction = String(item.stop_headsign || trip.trip_headsign || '');
        var epoch = Number(item.realtime_departure_time || item.departure_time || 0);
        if (epoch > 100000000000) epoch = epoch / 1000;
        if (route.lines.indexOf(line) >= 0 && direction.toLowerCase().indexOf(route.direction.toLowerCase()) >= 0 && epoch > now - 60) {
          list.push({ line: line, direction: direction, epoch: epoch });
        }
      });
      list.sort(function (a, b) { return a.epoch - b.epoch; });
      state.departures[route.stop] = list;
      state.errors[route.stop] = false;
    }).catch(function () {
      state.departures[route.stop] = null;
      state.errors[route.stop] = true;
    });
  }

  function readWeather() {
    return getJson(CONFIG.weatherUrl).then(function (payload) {
      var values = payload && payload.minutely_15 && payload.minutely_15.precipitation;
      if (!Array.isArray(values) || !values.length) throw new Error('Rain forecast unavailable');
      state.rain = values;
      state.rainAt = Date.now();
      state.weatherError = false;
    }).catch(function () {
      state.rain = null;
      state.rainAt = 0;
      state.weatherError = true;
    });
  }

  function refresh() {
    if (refreshPending) return;
    refreshPending = true;
    Promise.all([readWeather()].concat(routes.map(readDepartures))).then(function () {
      state.lastUpdate = Date.now();
      refreshPending = false;
      render();
    }, function () {
      refreshPending = false;
      render();
    });
  }

  function init() {
    var bus = document.querySelector('.bus');
    if (!bus || document.getElementById('pc-route-advice')) return;
    var card = node('section', 'pc-route-card');
    card.id = 'pc-route-advice';
    card.setAttribute('aria-live', 'polite');
    var controls = node('div', 'pc-route-controls');
    controls.appendChild(node('strong', '', '🧭 Ruta recomendada'));
    var home = node('button', '', '🏠 Desde casa');
    var office = node('button', '', '🏢 Desde oficina');
    home.type = office.type = 'button';
    home.addEventListener('click', function () { origin = 'home'; render(); });
    office.addEventListener('click', function () { origin = 'office'; render(); });
    controls.appendChild(home);
    controls.appendChild(office);
    card.appendChild(controls);
    card.appendChild(node('div', 'pc-route-result', 'Consultando salidas y lluvia…'));
    // Keep recommendation within the Hermes glass panel, above its heading and all three stops.
    bus.insertBefore(card, bus.firstChild);

    var style = node('style');
    style.textContent = '.pc-route-card{flex:none;padding:7px 10px;margin:0 0 7px;border:1px solid rgba(255,235,224,.22);border-radius:15px;background:linear-gradient(125deg,rgba(78,44,67,.62),rgba(36,32,57,.68));color:#fff8f1;box-shadow:0 5px 14px rgba(29,13,22,.15)}' +
      '.pc-route-controls{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px}.pc-route-controls strong{font-size:12px;margin-right:auto}.pc-route-controls button{border:1px solid rgba(255,220,207,.28);border-radius:9px;background:rgba(226,147,126,.13);color:inherit;padding:5px 8px;font:inherit;font-size:10px;min-height:28px}.pc-route-controls button[aria-pressed=true]{background:rgba(232,161,138,.3);border-color:rgba(255,220,207,.55)}' +
      '.pc-route-result{font-size:11px;line-height:1.3}.pc-route-result strong{font-size:14px}.pc-route-note{font-size:9px;color:#e8c8bd;margin-top:3px}.pc-route-warning{color:#ffe0a6;font-weight:650}.pc-route-card~.bus-heading{margin-top:0}' +
      '@media(min-width:761px) and (max-width:1100px) and (orientation:landscape){.pc-route-card{padding:6px 9px;margin-bottom:5px}.pc-route-controls{margin-bottom:3px}.pc-route-result{font-size:10px}.pc-route-note{font-size:8px}}' +
      '@media(max-height:700px){.pc-route-card{padding:5px 8px}.pc-route-controls button{padding:4px 7px;min-height:26px}}';
    document.head.appendChild(style);
    card._home = home;
    card._office = office;
    card._result = card.querySelector('.pc-route-result');
    render();
    refresh();
    setInterval(refresh, CONFIG.refreshMs);
    setInterval(render, 10000);
  }

  function rainAmount() {
    if (!state.rain || Date.now() - state.rainAt > CONFIG.rainMaxAgeMs) return null;
    return Math.max.apply(Math, state.rain.slice(0, 2).map(function (value) { return Number(value) || 0; }));
  }

  function render() {
    var card = document.getElementById('pc-route-advice');
    if (!card || !card._result) return;
    card._home.setAttribute('aria-pressed', origin === 'home' ? 'true' : 'false');
    card._office.setAttribute('aria-pressed', origin === 'office' ? 'true' : 'false');
    var result = card._result, rain = rainAmount();
    var wet = rain !== null && rain >= CONFIG.significantRainMmPer15Min;
    var candidates = [];
    routes.filter(function (route) { return route.origin === origin; }).forEach(function (route) {
      var departures = state.departures[route.stop];
      if (!departures) return;
      departures.forEach(function (departure) {
        var minutesUntil = (departure.epoch * 1000 - Date.now()) / 60000;
        var walkAndBuffer = route.minutes + CONFIG.safetyMarginMinutes;
        if (minutesUntil + 0.0001 >= walkAndBuffer) {
          candidates.push({ route: route, departure: departure, eta: Math.max(0, Math.ceil(minutesUntil)), leave: Math.max(0, Math.floor(minutesUntil - walkAndBuffer)) });
        }
      });
    });
    candidates.sort(function (a, b) { return a.departure.epoch - b.departure.epoch; });

    var errors = routes.filter(function (route) { return route.origin === origin && state.errors[route.stop]; });
    var unavailable = errors.length > 0 || state.weatherError || !state.lastUpdate;
    var choice = null;
    if (origin === 'home' && wet) {
      choice = candidates.filter(function (item) { return item.route.stop === 'churchilllaan'; })[0] || null;
    } else {
      choice = candidates[0] || null;
    }

    result.textContent = '';
    if (unavailable) {
      result.appendChild(node('div', 'pc-route-warning', '⚠️ Datos en vivo incompletos; verifica las salidas Hermes antes de salir.'));
    }
    if (origin === 'home' && wet && !choice) {
      result.appendChild(node('strong', '', '🌧️ Lluvia significativa: Churchilllaan recomendada'));
      result.appendChild(node('div', 'pc-route-warning', 'No hay una salida de Churchilllaan que puedas alcanzar con el margen configurado. No se recomienda otro autobús con lluvia.'));
    } else if (!choice) {
      result.appendChild(node('div', 'pc-route-warning', 'No hay salidas alcanzables confirmadas para este trayecto. No se recomienda ningún autobús.'));
    } else {
      result.appendChild(node('strong', '', choice.leave <= 0 ? 'SAL AHORA' : 'SAL EN ' + choice.leave + ' MIN'));
      result.appendChild(node('div', '', choice.route.mode + ' · ' + choice.route.name + ' · línea ' + choice.departure.line + ' en ' + choice.eta + ' min'));
      if (origin === 'home' && wet) result.appendChild(node('div', '', '🌧️ Lluvia significativa: Churchilllaan elegida automáticamente.'));
      result.appendChild(node('div', 'pc-route-note', (rain === null ? 'Previsión de lluvia no disponible; ' : '') + 'Trayecto ' + choice.route.minutes + ' min + margen configurable ' + CONFIG.safetyMarginMinutes + ' min. Horarios sujetos a cambios.'));
    }
    if (state.lastUpdate) result.appendChild(node('div', 'pc-route-note', 'Actualizado ' + new Date(state.lastUpdate).toLocaleTimeString('es-NL', { hour: '2-digit', minute: '2-digit' })));
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
