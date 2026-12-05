/* Panel Casa Atardecer: read-only smart Hermes route recommendation. */
(function () {
  'use strict';

  // Provisional values are intentionally easy to tune after real-world validation.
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
  var state = { rain: null, rainTimes: null, rainAt: 0, departures: {}, errors: {}, weatherError: false, lastUpdate: 0 };
  var origin = 'home';
  var requestCache = Object.create(null);
  var refreshPending = false;

  function node(tag, className, text) {
    var result = document.createElement(tag);
    if (className) result.className = className;
    if (text !== undefined) result.textContent = text;
    return result;
  }

  // Coalesce duplicate calls from this module and briefly reuse fresh response bodies.
  function getJson(url) {
    var now = Date.now(), cached = requestCache[url];
    if (cached && cached.promise) return cached.promise;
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
      var series = payload && payload.minutely_15;
      var values = series && series.precipitation;
      var times = series && series.time;
      if (!Array.isArray(values) || !values.length || !Array.isArray(times) || times.length !== values.length) {
        throw new Error('Forecast values or timestamps unavailable');
      }
      state.rain = values;
      state.rainTimes = times.map(function (value) { return new Date(value).getTime(); });
      state.rainAt = Date.now();
      state.weatherError = false;
    }).catch(function () {
      state.rain = null;
      state.rainTimes = null;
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
    // The existing Hermes panel owns its three stop cards; the advice is a compact
    // first row inside that panel, without replacing or reparenting any stop card.
    var bus = document.querySelector('.bus');
    if (!bus || document.getElementById('pc-route-advice')) return;
    var card = node('section', 'pc-route-card');
    card.id = 'pc-route-advice';
    card.setAttribute('aria-live', 'polite');
    var controls = node('div', 'pc-route-controls');
    controls.appendChild(node('strong', '', '🧭 Ruta recomendada'));
    var home = node('button', '', '🏠 Casa');
    var office = node('button', '', '🏢 Oficina');
    home.type = office.type = 'button';
    home.addEventListener('click', function () { origin = 'home'; render(); });
    office.addEventListener('click', function () { origin = 'office'; render(); });
    controls.appendChild(home);
    controls.appendChild(office);
    card.appendChild(controls);
    card.appendChild(node('div', 'pc-route-result', 'Consultando salidas y lluvia…'));
    bus.insertBefore(card, bus.firstChild);

    var style = node('style');
    style.textContent = '.pc-route-card{position:relative;z-index:1;flex:none;padding:5px 8px;margin:0 0 5px;border:1px solid rgba(255,235,224,.22);border-radius:13px;background:linear-gradient(125deg,rgba(78,44,67,.62),rgba(36,32,57,.68));color:#fff8f1;box-shadow:0 3px 8px rgba(29,13,22,.12)}' +
      '.pc-route-controls{display:flex;align-items:center;flex-wrap:wrap;margin-bottom:2px}.pc-route-controls>*{margin:0 5px 0 0}.pc-route-controls strong{font-size:11px;margin-right:auto}.pc-route-controls button{border:1px solid rgba(255,220,207,.35);border-radius:8px;background:rgba(226,147,126,.13);color:inherit;padding:4px 7px;font:inherit;font-size:10px;min-height:28px}.pc-route-controls button[aria-pressed=true]{background:rgba(232,161,138,.3)}' +
      '.pc-route-result{font-size:10px;line-height:1.25}.pc-route-result strong{font-size:12px}.pc-route-note{font-size:9px;color:#e8c8bd;margin-top:2px}.pc-route-warning{color:#ffe0a6;font-weight:650}' +
      '@media(min-width:761px) and (max-width:1100px) and (orientation:landscape){.pc-route-card{padding:4px 7px;margin-bottom:4px}.pc-route-result{font-size:9px}.pc-route-note{font-size:8px}}';
    document.head.appendChild(style);
    card._home = home;
    card._office = office;
    card._result = card.querySelector('.pc-route-result');
    render();
    refresh();
    setInterval(refresh, CONFIG.refreshMs);
    setInterval(render, 10000);
  }

  function rainDuring(startMs, durationMinutes) {
    if (!state.rain || !state.rainTimes || Date.now() - state.rainAt > CONFIG.rainMaxAgeMs) return null;
    var endMs = startMs + durationMinutes * 60000;
    var max = null;
    for (var i = 0; i < state.rain.length; i++) {
      var time = state.rainTimes[i];
      var value = Number(state.rain[i]);
      if (isFinite(time) && isFinite(value) && time >= startMs && time <= endMs) {
        max = max === null ? value : Math.max(max, value);
      }
    }
    return max;
  }

  function render() {
    var card = document.getElementById('pc-route-advice');
    if (!card || !card._result) return;
    card._home.setAttribute('aria-pressed', origin === 'home' ? 'true' : 'false');
    card._office.setAttribute('aria-pressed', origin === 'office' ? 'true' : 'false');

    var result = card._result;
    var candidates = [];
    var selectedRoutes = routes.filter(function (route) { return route.origin === origin; });
    selectedRoutes.forEach(function (route) {
      var departures = state.departures[route.stop];
      if (!Array.isArray(departures)) return;
      departures.forEach(function (departure) {
        var now = Date.now();
        var minutesUntil = (departure.epoch * 1000 - now) / 60000;
        var required = route.minutes + CONFIG.safetyMarginMinutes;
        if (minutesUntil >= required) {
          var leaveMs = departure.epoch * 1000 - required * 60000;
          candidates.push({ route: route, departure: departure, eta: Math.ceil(minutesUntil), leave: Math.floor(minutesUntil - required), rain: rainDuring(leaveMs, route.minutes) });
        }
      });
    });
    candidates.sort(function (a, b) { return a.departure.epoch - b.departure.epoch; });

    var busError = selectedRoutes.some(function (route) { return state.errors[route.stop] === true; });
    var weatherUnavailable = !state.rain || !state.rainTimes || Date.now() - state.rainAt > CONFIG.rainMaxAgeMs;
    var incomplete = busError || weatherUnavailable || !state.lastUpdate;
    var rainExpected = origin === 'home' && candidates.some(function (item) {
      return item.rain !== null && item.rain >= CONFIG.significantRainMmPer15Min;
    });
    var choice = null;
    if (rainExpected) {
      choice = candidates.filter(function (item) {
        return item.route.stop === 'churchilllaan' && item.rain !== null && item.rain >= CONFIG.significantRainMmPer15Min;
      })[0] || null;
    } else {
      choice = candidates[0] || null;
    }

    result.textContent = '';
    if (incomplete) {
      result.appendChild(node('div', 'pc-route-warning', '⚠️ Datos en vivo incompletos; verifica salidas y previsión.'));
    }
    if (rainExpected && !choice) {
      result.appendChild(node('strong', '', '🌧️ Lluvia prevista durante el trayecto: prioriza Churchilllaan'));
      result.appendChild(node('div', 'pc-route-warning', 'No hay una salida de Churchilllaan alcanzable con el margen configurado. No se recomienda otro autobús con lluvia.'));
    } else if (!choice) {
      var failures = selectedRoutes.filter(function (route) { return state.errors[route.stop] === true; });
      var allLoaded = selectedRoutes.every(function (route) { return Array.isArray(state.departures[route.stop]); });
      var text = failures.length ? 'No se pudieron consultar una o más paradas; no se recomienda ningún autobús con datos incompletos.' :
        (allLoaded ? 'No hay salidas alcanzables confirmadas con el margen configurado.' : 'Consultando salidas; todavía no hay datos suficientes.');
      result.appendChild(node('div', 'pc-route-warning', text));
      if (weatherUnavailable && origin === 'home') result.appendChild(node('div', 'pc-route-note', 'La previsión no está disponible; no se puede aplicar la preferencia por lluvia.'));
    } else {
      result.appendChild(node('strong', '', choice.leave <= 0 ? 'SAL AHORA' : 'SAL EN ' + choice.leave + ' MIN'));
      result.appendChild(node('div', '', choice.route.mode + ' · ' + choice.route.name + ' · línea ' + choice.departure.line + ' en ' + choice.eta + ' min'));
      if (rainExpected) result.appendChild(node('div', '', '🌧️ Churchilllaan elegida por lluvia prevista en el trayecto a la parada.'));
      else if (weatherUnavailable && origin === 'home') result.appendChild(node('div', 'pc-route-note', 'Previsión no disponible; se muestra la salida alcanzable más próxima, sin evaluar lluvia.'));
      else result.appendChild(node('div', 'pc-route-note', 'Elegida por ser la salida alcanzable más próxima según los datos actuales.'));
      result.appendChild(node('div', 'pc-route-note', 'Trayecto ' + choice.route.minutes + ' min + margen configurable ' + CONFIG.safetyMarginMinutes + ' min.'));
    }
    if (state.lastUpdate) result.appendChild(node('div', 'pc-route-note', 'Consulta ' + new Date(state.lastUpdate).toLocaleTimeString('es-NL', { hour: '2-digit', minute: '2-digit' }) + (incomplete ? ' · incompleta' : '')));
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
