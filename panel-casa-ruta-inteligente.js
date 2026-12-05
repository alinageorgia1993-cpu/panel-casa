/* Panel Casa: route recommendation module (read-only). Include with:
   <script src="panel-casa-ruta-inteligente.js" defer></script>
   after existing application script. Does not alter existing Hermes / weather calls.
*/
(function () {
  'use strict';
  var ROUTES = [
    {stop:'churchilllaan', name:'Churchilllaan', mode:'🚶 A pie', minutes:10, direction:'Eindhoven Station', lines:['323','404'], context:'home'},
    {stop:'woensxl', name:'WoensXL', mode:'🚲 En bicicleta', minutes:12, direction:'Airport', lines:['400'], context:'home'},
    {stop:'bic', name:'BIC', mode:'🚶 A pie desde la oficina', minutes:10, direction:'Eindhoven Station', lines:['400'], context:'office'}
  ];
  var margin=3; // Suggested buffer, not confirmed by user
  var state={rain:null, departures:{}, updated:0, rainUpdated:0, errors:{}};
  var origin='home';
  function el(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;}
  function init(){
    var host=document.querySelector('.bus')||document.querySelector('.buses');
    if(!host)return;
    var card=el('section','pc-route-card');card.id='pc-route-advice';
    var controls=el('div','pc-route-controls');
    var title=el('strong','', '🧭 ¿Cómo voy hoy?');controls.appendChild(title);
    var home=el('button','','🏠 Desde casa');var office=el('button','','🏢 Desde oficina');
    home.type=office.type='button';
    home.onclick=function(){origin='home';render();};office.onclick=function(){origin='office';render();};
    controls.appendChild(home);controls.appendChild(office);
    card.appendChild(controls);card.appendChild(el('div','pc-route-result','Consultando autobuses y lluvia…'));
    host.parentNode.insertBefore(card,host);
    var css=el('style');css.textContent='\
.pc-route-card{flex:none;padding:12px 16px;border:1px solid rgba(255,238,221,.45);border-radius:18px;background:linear-gradient(125deg,rgba(78,44,67,.75),rgba(36,32,57,.8));color:#fff6ef;box-shadow:inset 0 1px rgba(255,255,255,.18),0 8px 25px rgba(28,15,32,.16);font-family:-apple-system,BlinkMacSystemFont,Arial,sans-serif}\
.pc-route-controls{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:7px}.pc-route-controls strong{font-size:15px;margin-right:auto}.pc-route-controls button{border:1px solid rgba(255,233,216,.3);background:rgba(255,235,217,.12);border-radius:12px;padding:7px 9px;font-size:11px;min-height:34px;color:#fff5ee}.pc-route-controls button[aria-pressed="true"]{background:rgba(249,185,146,.36);border-color:rgba(255,235,217,.55)}\
.pc-route-result{font-size:13px;line-height:1.45}.pc-route-result strong{font-size:17px}.pc-route-note{font-size:10px;color:#e8c8bd;margin-top:4px}@media(max-height:700px){.pc-route-card{padding:8px 11px}.pc-route-result{font-size:11px}.pc-route-result strong{font-size:14px}}';
    document.head.appendChild(css);
    state.home=home;state.office=office;state.result=card.querySelector('.pc-route-result');
    render();refresh();setInterval(refresh,30000);setInterval(render,10000);
  }
  function fetchWeather(){
    return fetch('https://api.open-meteo.com/v1/forecast?latitude=51.44&longitude=5.50&minutely_15=precipitation&forecast_minutely_15=8&timezone=Europe%2FAmsterdam',{cache:'no-store'})
      .then(function(r){if(!r.ok)throw Error('Weather '+r.status);return r.json();})
      .then(function(j){var arr=j.minutely_15&&j.minutely_15.precipitation;if(!Array.isArray(arr)||!arr.length)throw Error('Missing precipitation');state.rain=arr;state.rainUpdated=Date.now();})
      .catch(function(){state.rain=null;state.rainUpdated=0;});
  }
  function fetchRoute(route){
    return fetch('https://panel-casa.alinageorgia1993.workers.dev/api/hermes?stop='+route.stop,{cache:'no-store',headers:{Accept:'application/json'}})
      .then(function(r){if(!r.ok)throw Error('Hermes '+r.status);return r.json();})
      .then(function(j){var results=j&&j.results||[];var deps=results[0]&&results[0].departures;if(!Array.isArray(deps))throw Error('Missing departures');var now=Date.now()/1000;var list=[];
        deps.forEach(function(d){var t=d.tripdata||{},line=String((t.route||{}).route_short_name||''),dir=String(d.stop_headsign||t.trip_headsign||''),epoch=Number(d.realtime_departure_time||d.departure_time||0);
          if(route.lines.indexOf(line)>=0&&dir.toLowerCase().indexOf(route.direction.toLowerCase())>=0&&epoch>now-60)list.push({line:line,epoch:epoch,direction:dir});
        });list.sort(function(a,b){return a.epoch-b.epoch;});state.departures[route.stop]=list;state.errors[route.stop]=false;})
      .catch(function(){state.errors[route.stop]=true;state.departures[route.stop]=null;});
  }
  function refresh(){Promise.all([fetchWeather()].concat(ROUTES.map(fetchRoute))).then(function(){state.updated=Date.now();render();});}
  function rainfallFor(minutes){if(!state.rain||Date.now()-state.rainUpdated>20*60000)return null;var n=Math.min(state.rain.length,Math.max(1,Math.ceil((minutes+margin)/15)));return Math.max.apply(null,state.rain.slice(0,n));}
  function render(){if(!state.result)return;state.home.setAttribute('aria-pressed',origin==='home'?'true':'false');state.office.setAttribute('aria-pressed',origin==='office'?'true':'false');
    var routes=ROUTES.filter(function(r){return r.context===origin;});var rain=rainfallFor(15);var wet=rain!==null&&rain>=0.5; // Proposed threshold; tune after user testing
    var options=[];routes.forEach(function(r){var list=state.departures[r.stop];if(!list)return;list.forEach(function(d){var eta=Math.ceil((d.epoch*1000-Date.now())/60000);var leave=eta-r.minutes-margin;if(leave>=0)options.push({route:r,dep:d,eta:eta,leave:leave});});});
    options.sort(function(a,b){return a.dep.epoch-b.dep.epoch;});
    if(!options.length){state.result.textContent='No hay una salida alcanzable confirmada para este trayecto. Consulta las salidas Hermes; no se recomienda una ruta sin datos suficientes.';return;}
    var chosen;
    if(origin==='home'&&wet){chosen=options.filter(function(o){return o.route.stop==='churchilllaan';})[0];if(!chosen){state.result.textContent='🌧️ Se prevé lluvia durante el trayecto. Churchilllaan es la opción a pie, pero no hay un autobús alcanzable confirmado. Comprueba las próximas salidas.';return;}}
    else chosen=options[0];
    var o=chosen;var weatherNote=origin==='office'?'Trayecto desde la oficina.':rain===null?'Previsión de lluvia no disponible; recomendación basada solo en horarios.':wet?'🌧️ Lluvia prevista: se prioriza ir andando a Churchilllaan.':'🌤️ Sin lluvia intensa prevista: se comparan salidas alcanzables.';
    var heading=(o.leave<=1?'SAL AHORA': 'SAL EN '+o.leave+' MIN');
    state.result.textContent='';var h=el('strong','',heading);state.result.appendChild(h);
    state.result.appendChild(el('div','',o.route.mode+' · '+o.route.name+' · línea '+o.dep.line+' en '+o.eta+' min'));
    state.result.appendChild(el('div','pc-route-note',weatherNote+' Trayecto '+o.route.minutes+' min + margen propuesto '+margin+' min. Horarios sujetos a cambios.'));
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
