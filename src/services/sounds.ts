export function playCue(name = 'chime') {
  if (name === 'off' || typeof AudioContext === 'undefined') return;
  const audio = new AudioContext();
  const notes = name === 'pulse' ? [330, 330, 495] : name === 'soft' ? [440, 554] : [523, 659, 784];
  notes.forEach((frequency, index) => {
    const start = audio.currentTime + index * .14;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = frequency;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(.07, start + .018);
    gain.gain.exponentialRampToValueAtTime(.0001, start + .45);
    osc.connect(gain).connect(audio.destination);
    osc.start(start);
    osc.stop(start + .46);
  });
  setTimeout(() => void audio.close(), 1200);
}
