import { makeStory } from './replay-story.mjs';

const SPEEDS = [0.5, 1, 1.5, 2];

class ReplayPlayer {
  #render;
  #paint;
  #requestFrame;
  #cancelFrame;
  #frame;
  #timestamp;
  #visible = false;
  #playing;
  #reduced;
  #time = 0;
  #duration = 0;
  #speed = 1;
  #story = null;
  #pending = null;
  #sourceStatus = 'loading';

  constructor({ render, paint, reduced = false, requestFrame = defaultRequestFrame, cancelFrame = defaultCancelFrame }) {
    this.#render = render;
    this.#paint = paint;
    this.#requestFrame = requestFrame;
    this.#cancelFrame = cancelFrame;
    this.#reduced = reduced;
    this.#playing = !reduced;
  }

  setReplay(replay, source) {
    const last = this.#pending ?? this.#story;
    this.#sourceStatus = source;
    if (!last) this.#activate(makeStory(replay));
    else if (replay.edition > last.edition) this.#pending = makeStory(replay);
    this.#present();
  }

  reportError() {
    this.#sourceStatus = this.#story ? 'offline' : 'error';
    this.#present();
  }

  setVisible(visible) {
    if (this.#visible === visible) return;
    this.#visible = visible;
    if (!visible) this.#stopFrames();
    this.#present();
  }

  setReduced(reduced) {
    if (this.#reduced === reduced) return;
    this.#reduced = reduced;
    if (reduced) {
      this.#playing = false;
      this.#stopFrames();
    }
    this.#present();
  }

  toggle() {
    if (!this.#story) return;
    this.#playing = !this.#playing;
    if (!this.#playing) this.#stopFrames();
    this.#present();
  }

  seek(seconds) {
    if (!this.#story || !Number.isFinite(seconds)) return;
    this.#time = Math.max(0, Math.min(seconds, this.#duration));
    this.#timestamp = undefined;
    this.#present();
  }

  setSpeed(speed) {
    if (!SPEEDS.includes(speed) || speed === this.#speed) return;
    this.#speed = speed;
    this.#timestamp = undefined;
    this.#present();
  }

  #activate(story) {
    this.#story = story;
    const ending = story.events.at(-1);
    this.#duration = ending.at + ending.duration;
    this.#pending = null;
  }

  #stopFrames() {
    if (this.#frame !== undefined) this.#cancelFrame(this.#frame);
    this.#frame = undefined;
    this.#timestamp = undefined;
  }

  #advance = (timestamp) => {
    this.#frame = undefined;
    const elapsed = (timestamp - (this.#timestamp ?? timestamp)) / 1000;
    this.#timestamp = timestamp;
    this.#time += elapsed * this.#speed;
    if (this.#time >= this.#duration) {
      this.#time -= this.#duration;
      if (this.#pending) this.#activate(this.#pending);
      this.#time %= this.#duration;
    }
    this.#present();
  };

  #present() {
    if (!this.#visible) return;
    const story = this.#story;
    const time = this.#time;
    const events = story?.events;
    const index = events?.findLastIndex(({ at }) => at <= time) ?? 0;
    const playing = Boolean(story && this.#playing);
    const status = this.#pending && this.#sourceStatus === 'online' ? 'pending' : this.#sourceStatus;
    this.#render({ story, index, time, duration: this.#duration, playing, speed: this.#speed, status });
    this.#paint(this.#stageFrame(events, index, playing));
    if (playing && this.#frame === undefined) this.#frame = this.#requestFrame(this.#advance);
  }

  #stageFrame(events, index, playing) {
    const time = this.#time;
    const scene = events?.[index];
    return {
      time, playing, reduced: this.#reduced, compact: false,
      demoStep: this.#story?.demo === true ? index : null,
      phase: scene ? (time - scene.at) / scene.duration : 0,
      site: scene?.site ?? 'idle',
      from: events?.[index - 1]?.site ?? events?.at(-1).site ?? 'idle',
      action: scene?.action ?? 'idle',
    };
  }

  destroy() {
    this.#visible = false;
    this.#stopFrames();
  }
}

const defaultRequestFrame = (draw) => requestAnimationFrame(draw);
const defaultCancelFrame = (id) => cancelAnimationFrame(id);

export function createReplayPlayer(options) {
  return new ReplayPlayer(options);
}
