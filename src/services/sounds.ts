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

export function trainingSound(settings: { pulse?: boolean; trainingSound?: string }) {
  return settings.trainingSound ?? 'off';
}

export function playTrainingSound(name: string, repeat = false) {
  if (name === 'off' || typeof AudioContext === 'undefined') return;
  const audio = new AudioContext();
  const tick = () => {
    const note = (hz: number, end: number, length: number, delay = 0) => {
      const at = audio.currentTime + delay;
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      tone.frequency.setValueAtTime(hz, at);
      tone.frequency.exponentialRampToValueAtTime(end, at + length * .68);
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(.028, at + .012);
      gain.gain.exponentialRampToValueAtTime(.0001, at + length);
      tone.connect(gain).connect(audio.destination);
      tone.start(at);
      tone.stop(at + length);
    };
    switch (name) {
      case 'pulse': note(720, 620, .14); break;
      case 'monitor': note(988, 988, .13); break;
      case 'drop': note(375, 840, .17); break;
      case 'duet': note(330, 330, .22); note(495, 495, .28, .16); break;
      default: note(294, 277, .48);
    }
  };
  tick();
  if (!repeat) {
    window.setTimeout(() => void audio.close(), 600);
    return;
  }
  const timer = window.setInterval(tick, name === 'monitor' ? 1000 : 1800);
  return () => {
    window.clearInterval(timer);
    void audio.close();
  };
}
