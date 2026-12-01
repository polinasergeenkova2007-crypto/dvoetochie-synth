'use strict';

function connectTempoSpiral(input, output, canvas) {
  const size = 248;
  const center = size / 2;
  const min = Number(input.min);
  const max = Number(input.max);
  const points = Array.from({length: max - min + 1}, (_, index) => {
    const progress = index / (max - min);
    const angle = -Math.PI / 2 + progress * Math.PI * 5.5;
    const radius = 18 + progress * 82;
    return {x: center + Math.cos(angle) * radius, y: center + Math.sin(angle) * radius};
  });

  function draw() {
    const value = input.valueAsNumber;
    output.textContent = String(value);
    const density = window.devicePixelRatio || 1;
    canvas.width = canvas.height = Math.round(size * density);
    const context = canvas.getContext('2d');
    context.scale(density, density);
    context.beginPath();
    points.forEach(({x, y}, index) => {
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
    context.strokeStyle = '#777b989e';
    context.lineWidth = 0.8;
    context.stroke();

    context.font = '10px Helvetica Neue, Arial, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    for (let tick = min; tick <= max; tick += 20) {
      const {x, y} = points[tick - min];
      context.fillStyle = '#f7edf7';
      context.fillRect(x - 10, y - 6, 20, 12);
      context.fillStyle = '#454b66';
      context.fillText(tick, x, y);
    }

    const {x, y} = points[value - min];
    const halo = context.createRadialGradient(x, y, 2, x, y, 21);
    halo.addColorStop(0, '#ee9874ed');
    halo.addColorStop(1, '#ee987400');
    context.fillStyle = halo;
    context.fillRect(x - 21, y - 21, 42, 42);
    context.beginPath();
    context.arc(x, y, 4.5, 0, Math.PI * 2);
    context.fillStyle = '#373755';
    context.fill();
    context.strokeStyle = '#fff8e8';
    context.lineWidth = 1.4;
    context.stroke();
  }

  function setFromPointer(event) {
    const bounds = canvas.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width * size;
    const y = (event.clientY - bounds.top) / bounds.height * size;
    let closest = 0;
    let distance = Infinity;
    points.forEach((point, index) => {
      const squared = (point.x - x) ** 2 + (point.y - y) ** 2;
      if (squared < distance) {
        closest = index;
        distance = squared;
      }
    });
    if (input.valueAsNumber === min + closest) return;
    input.value = min + closest;
    input.dispatchEvent(new Event('input', {bubbles: true}));
  }

  canvas.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    input.focus({preventScroll: true});
    canvas.setPointerCapture(event.pointerId);
    setFromPointer(event);
  });
  canvas.addEventListener('pointermove', event => {
    if (canvas.hasPointerCapture(event.pointerId)) setFromPointer(event);
  });
  input.addEventListener('input', draw);
  draw();
}
