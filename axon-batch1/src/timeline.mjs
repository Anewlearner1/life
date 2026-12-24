// Turns an episode into timed shots. Shot length = voice clip + breathing room, never below `hold`.
export const FPS = 30;
export const LEAD = 0.12;
const TAIL = 0.45;
const MIN = {hook: 3, target: 4, setup: 3.6, move: 3.4, error: 5.2, fix: 3.6, replay: 2.8, dose: 4, cta: 4};

export function timeline(episode, durations) {
  let frame = 0;
  const shots = episode.shots.map((shot, index) => {
    const key = `${episode.id}-${String(index).padStart(2, '0')}`;
    const voice = durations[key];
    if (!voice) throw new Error('Missing voice clip ' + key);
    const seconds = Math.max(voice + LEAD + TAIL, shot.hold ?? 0, MIN[shot.s]);
    const frames = Math.round(seconds * FPS);
    const item = {...shot, key, index, voice, start: frame, frames};
    frame += frames;
    return item;
  });
  return {shots, frames: frame, seconds: frame / FPS};
}
