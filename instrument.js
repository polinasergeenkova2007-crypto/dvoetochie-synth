'use strict';

const STEPS = 16;
const NOTE_NAMES = ['До', 'До♯', 'Ре', 'Ми♭', 'Ми', 'Фа', 'Фа♯', 'Соль', 'Ля♭', 'Ля', 'Си♭', 'Си'];
const VOICES = [
  {name: 'Контур', role: 'Бас · пила', cutoff: 720, echo: 0.22, pan: -0.52, scale: [36, 39, 43, 46, 48]},
  {name: 'Отблеск', role: 'Мелодия · треугольник', cutoff: 3200, echo: 0.46, pan: 0.52, scale: [60, 63, 67, 70, 72]}
];
const SCENES = [
  {name: 'Импульс', tracks: [{0:36, 4:36, 7:43, 8:36, 12:39, 14:46}, {2:67, 6:70, 10:63, 13:67}]},
  {name: 'Дробь', tracks: [{0:36, 3:36, 5:39, 8:43, 10:36, 12:46, 15:43}, {1:72, 4:67, 6:70, 9:63, 11:67, 14:70}]},
  {name: 'Разряд', tracks: [{0:36, 7:48, 10:43, 12:36}, {0:72, 3:70, 7:67, 10:63, 14:60}]}
].map(scene => ({
  name: scene.name,
  tracks: scene.tracks.map(track => Array.from({length: STEPS}, (_, step) => track[step] ?? null))
}));

const voices = VOICES.map(voice => ({...voice, muted: false}));
const transport = {playing: false, starting: false, scene: 0, queuedScene: null, displayedScene: 0, step: 0, bar: 1};
const controls = {
  play: document.querySelector('#play'),
  tempo: document.querySelector('#tempo'),
  tempoValue: document.querySelector('#tempo-value'),
  master: document.querySelector('#master'),
  masterValue: document.querySelector('#master-value'),
  position: document.querySelector('#position'),
  sceneStatus: document.querySelector('#scene-status')
};
let engine;
let schedulerId;
let frameId;
let nextTime;
const scheduled = [];

function button(label, className, action) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = className;
  element.textContent = label;
  element.addEventListener('click', action);
  return element;
}

const sceneButtons = SCENES.map(({name}, index) => {
  const element = button(String(index + 1), 'scene', () => selectScene(index));
  element.setAttribute('aria-label', name);
  element.title = name;
  document.querySelector('#scenes').append(element);
  return element;
});

function paintRange(input, target = input) {
  const fraction = (input.valueAsNumber - Number(input.min)) / (Number(input.max) - Number(input.min));
  target.style.setProperty('--fill', fraction * 100 + '%');
}

function makeEffectControl(parent, index, {key, label, min, max, step, format}) {
  const wrapper = document.createElement('label');
  wrapper.className = 'parameter';
  const wave = index === 1 && key === 'echo';
  if (wave) wrapper.classList.add('wave-meter');
  const heading = document.createElement('span');
  heading.textContent = label;
  heading.className = 'control-caption';
  const output = document.createElement('output');
  const stage = document.createElement('span');
  stage.className = 'effect-stage';
  stage.innerHTML = '<span class="effect-bloom" aria-hidden="true"></span><span class="effect-point" aria-hidden="true"></span>';
  if (wave) {
    const bars = document.createElement('span');
    bars.className = 'wave-bars';
    bars.setAttribute('aria-hidden', 'true');
    for (const height of [46, 55, 31, 28, 48, 40, 52, 62, 40, 53, 35, 23, 37, 61, 49, 70, 55, 29, 15, 13, 43, 55, 38, 57, 62, 46, 68, 86, 59, 71, 90]) {
      const bar = document.createElement('i');
      bar.style.height = height + '%';
      bars.append(bar);
    }
    stage.prepend(bars);
  }
  const input = document.createElement('input');
  input.type = 'range';
  const vertical = parent.classList.contains('effect-plot');
  if (vertical) input.setAttribute('aria-orientation', 'vertical');
  input.setAttribute('aria-label', label + ' · ' + voices[index].name);
  input.title = label;
  input.min = min;
  input.max = max;
  input.step = step;
  input.value = voices[index][key];
  output.textContent = format(Number(input.value));
  paintRange(input, stage);
  input.addEventListener('input', () => {
    voices[index][key] = Number(input.value);
    output.textContent = format(voices[index][key]);
    paintRange(input, stage);
    if (wave) paintRange(input, wrapper);
    if (vertical) drawEffectContour(parent);
    engine?.setVoice(index, voices[index]);
  });
  if (wave) paintRange(input, wrapper);
  stage.append(input);
  wrapper.append(output, stage, heading);
  parent.append(wrapper);
}

function makeVoice({name, role}, index) {
  const section = document.createElement('section');
  section.className = 'voice';
  section.dataset.voice = index;
  section.setAttribute('aria-labelledby', 'voice-title-' + index);
  section.innerHTML = `<div class="voice-header"><div><p class="visually-hidden">${role}</p><h2 class="voice-caption" id="voice-title-${index}">${name}</h2></div><div class="voice-actions"></div></div>
    <div class="sequence" role="group" aria-label="Шаги голоса «${name}»"><canvas aria-hidden="true"></canvas></div>`;
  const actions = section.querySelector('.voice-actions');
  const mute = button('◖))', 'utility mute', () => toggleMute(index));
  mute.setAttribute('aria-label', 'Заглушить голос «' + name + '»');
  mute.setAttribute('aria-pressed', 'false');
  mute.title = 'Заглушить';
  const random = button('⤨', 'utility', () => varyTrack(index));
  random.setAttribute('aria-label', 'Вариация · ' + name);
  random.title = 'Вариация';
  actions.append(random, mute);
  const sequence = section.querySelector('.sequence');
  const steps = [];
  for (let beat = 0; beat < 4; beat++) {
    const group = document.createElement('div');
    group.className = 'beat';
    sequence.append(group);
    for (let offset = 0; offset < 4; offset++) {
      const step = beat * 4 + offset;
      const pad = button('', 'step', event => editStep(index, step, event));
      pad.innerHTML = `<span class="step-number">${String(step + 1).padStart(2, '0')}</span><span class="step-pitch-range" aria-hidden="true"><span class="step-marker"></span></span>`;
      group.append(pad);
      steps.push(pad);
    }
  }
  const parameters = document.createElement('section');
  parameters.className = 'parameters';
  parameters.dataset.voice = index;
  const parameterTitle = document.createElement('h3');
  parameterTitle.textContent = name;
  parameterTitle.className = 'voice-caption';
  parameters.append(parameterTitle);
  const plot = document.createElement('div');
  plot.className = index === 0 ? 'effect-plot' : 'effect-meters';
  if (index === 0) {
    plot.innerHTML = '<canvas aria-hidden="true"></canvas>';
    new ResizeObserver(() => drawEffectContour(plot)).observe(plot);
  }
  parameters.append(plot);
  document.querySelector('#effects').append(parameters);
  makeEffectControl(plot, index, {key:'cutoff', label:'Фильтр', min:150, max:6500, step:10, format: value => String(value)});
  makeEffectControl(plot, index, {key:'echo', label:'Эхо', min:0, max:1, step:0.01, format: value => String(Math.round(value * 100))});
  makeEffectControl(plot, index, {key:'pan', label:'Панорама', min:-1, max:1, step:0.01, format: value => String(Math.round(value * 100))});
  document.querySelector('#voices').append(section);
  return {section, mute, steps, canvas: sequence.querySelector('canvas')};
}

const voiceViews = voices.map(makeVoice);
voiceViews.forEach(({canvas}, index) => {
  new ResizeObserver(() => drawContour(index)).observe(canvas);
});

function drawEffectContour(plot) {
  drawLine(plot.querySelector('canvas'), plot.querySelectorAll('.effect-point'), '#8c728f');
}

function drawContour(index) {
  const {canvas, steps} = voiceViews[index];
  const markers = steps.filter(step => step.getAttribute('aria-pressed') === 'true')
    .map(step => step.querySelector('.step-marker'));
  drawLine(canvas, markers, index === 0 ? '#6c659d' : '#9d586e');
}

function drawLine(canvas, markers, color) {
  const bounds = canvas.getBoundingClientRect();
  const density = window.devicePixelRatio;
  canvas.width = Math.round(bounds.width * density);
  canvas.height = Math.round(bounds.height * density);
  const context = canvas.getContext('2d');
  context.scale(density, density);
  context.strokeStyle = color;
  context.lineWidth = 1;
  context.beginPath();
  markers.forEach((marker, index) => {
    const point = marker.getBoundingClientRect();
    const x = point.left + point.width / 2 - bounds.left;
    const y = point.top + point.height / 2 - bounds.top;
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  });
  context.stroke();
}

function noteName(midi) {
  return NOTE_NAMES[midi % 12] + (Math.floor(midi / 12) - 1);
}

function toggleMute(index) {
  const voice = voices[index];
  voice.muted = !voice.muted;
  voiceViews[index].mute.setAttribute('aria-pressed', String(voice.muted));
  voiceViews[index].mute.textContent = voice.muted ? '◖×' : '◖))';
  voiceViews[index].section.classList.toggle('is-muted', voice.muted);
  engine?.setVoice(index, voice);
}

function editStep(index, step, event) {
  const track = SCENES[transport.displayedScene].tracks[index];
  const scale = voices[index].scale;
  const previous = track[step];
  if (event.shiftKey) {
    track[step] = scale[(scale.indexOf(previous) + 1) % scale.length];
  } else if (event.detail === 0) {
    track[step] = previous === null ? scale[0] : null;
  } else {
    const bounds = event.currentTarget.querySelector('.step-pitch-range').getBoundingClientRect();
    const height = Math.min(1, Math.max(0, (bounds.bottom - event.clientY) / bounds.height));
    const note = scale[Math.round(height * (scale.length - 1))];
    track[step] = previous === note ? null : note;
  }
  renderTrack(index);
}

function varyTrack(index) {
  const track = SCENES[transport.displayedScene].tracks[index];
  const scale = voices[index].scale;
  const old = track.slice();
  const pick = () => scale[Math.floor(Math.random() * scale.length)];
  for (let step = 0; step < STEPS; step++) {
    track[step] = Math.random() < (step % 4 === 0 ? 0.56 : 0.29) ? pick() : null;
  }
  if (track.every(note => note === null)) track[0] = pick();
  if (track.every((note, step) => note === old[step])) track[15] = old[15] === null ? pick() : null;
  renderTrack(index);
}

function renderTrack(index) {
  const notes = SCENES[transport.displayedScene].tracks[index];
  voiceViews[index].steps.forEach((pad, step) => {
    const note = notes[step];
    pad.setAttribute('aria-pressed', String(note !== null));
    pad.setAttribute('aria-label', 'Шаг ' + (step + 1) + ', ' + (note === null ? 'пауза' : noteName(note)));
    const scale = voices[index].scale;
    pad.style.setProperty('--pitch-position', note === null ? 0 : scale.indexOf(note) / (scale.length - 1));
  });
  drawContour(index);
}

function renderScene() {
  sceneButtons.forEach((element, index) => {
    element.setAttribute('aria-pressed', String(index === transport.displayedScene));
    element.classList.toggle('is-queued', index === transport.queuedScene);
  });
  const queued = transport.queuedScene;
  controls.sceneStatus.textContent = queued === null
    ? 'Смена сцены во время игры — с нового такта.'
    : 'Следующий такт · «' + SCENES[queued].name + '»';
  voices.forEach((_, index) => renderTrack(index));
}

function selectScene(index) {
  if (transport.playing) {
    transport.queuedScene = index === transport.scene ? null : index;
  } else {
    transport.scene = index;
    transport.displayedScene = index;
  }
  renderScene();
}

function tempo() {
  return Math.min(180, Math.max(60, controls.tempo.valueAsNumber || 112));
}

function schedule() {
  const now = engine.context.currentTime;
  if (nextTime < now) nextTime = now + 0.02;
  while (nextTime < now + 0.09) {
    const {step, bar} = transport;
    if (step === 0 && transport.queuedScene !== null) {
      transport.scene = transport.queuedScene;
      transport.queuedScene = null;
    }
    const scene = transport.scene;
    const beatDuration = 60 / tempo();
    SCENES[scene].tracks.forEach((track, index) => {
      if (track[step] !== null) engine.schedule(index, track[step], nextTime, beatDuration, step % 4 === 0);
    });
    scheduled.push({step, bar, scene, time: nextTime});
    nextTime += beatDuration / 4;
    transport.step = (step + 1) % STEPS;
    if (transport.step === 0) transport.bar++;
  }
}

function drawPlayhead() {
  let current;
  while (scheduled.length && scheduled[0].time <= engine.context.currentTime) {
    current = scheduled.shift();
  }
  if (current) {
    if (current.scene !== transport.displayedScene) {
      transport.displayedScene = current.scene;
      renderScene();
    }
    controls.position.textContent = String(current.bar).padStart(2, '0') + ' / ' + String(current.step + 1).padStart(2, '0');
    voiceViews.forEach(({steps}) => steps.forEach((pad, step) => pad.classList.toggle('is-playing', step === current.step)));
  }
  frameId = requestAnimationFrame(drawPlayhead);
}

function setMaster() {
  controls.masterValue.textContent = controls.master.value;
  engine?.setMaster(Number(controls.master.value) / 100);
}

async function togglePlay() {
  if (transport.starting) return;
  if (transport.playing) {
    clearInterval(schedulerId);
    cancelAnimationFrame(frameId);
    engine.stop();
    scheduled.length = 0;
    Object.assign(transport, {playing:false, scene:transport.displayedScene, queuedScene:null});
    controls.play.setAttribute('aria-pressed', 'false');
    controls.play.textContent = '▶';
    controls.play.setAttribute('aria-label', 'Запуск');
    controls.play.title = 'Запуск';
    controls.position.textContent = '00 / 00';
    voiceViews.forEach(({steps}) => steps.forEach(pad => pad.classList.remove('is-playing')));
    renderScene();
    return;
  }
  transport.starting = true;
  try {
    engine ??= new SynthEngine();
    await engine.context.resume();
    setMaster();
    voices.forEach((voice, index) => engine.setVoice(index, voice));
    Object.assign(transport, {playing:true, step:0, bar:1});
    nextTime = engine.context.currentTime + 0.055;
    controls.play.setAttribute('aria-pressed', 'true');
    controls.play.textContent = '■';
    controls.play.setAttribute('aria-label', 'Стоп');
    controls.play.title = 'Стоп';
    renderScene();
    schedule();
    schedulerId = setInterval(schedule, 24);
    frameId = requestAnimationFrame(drawPlayhead);
  } catch (error) {
    controls.sceneStatus.textContent = 'Не удалось запустить звук. Попробуйте снова.';
    console.error(error);
  } finally {
    transport.starting = false;
  }
}

controls.play.addEventListener('click', togglePlay);
controls.master.addEventListener('input', () => {
  paintRange(controls.master);
  setMaster();
});
connectTempoSpiral(controls.tempo, controls.tempoValue, document.querySelector('#tempo-spiral'));
paintRange(controls.master);
window.addEventListener('keydown', event => {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.target.closest('input, textarea, select, [contenteditable]')) return;
  if (event.code === 'Space' && !event.target.closest('button')) {
    event.preventDefault();
    togglePlay();
  }
  if (['Digit1', 'Digit2', 'Digit3'].includes(event.code)) selectScene(Number(event.code.slice(-1)) - 1);
  if (event.code === 'KeyQ') toggleMute(0);
  if (event.code === 'KeyW') toggleMute(1);
});
renderScene();
