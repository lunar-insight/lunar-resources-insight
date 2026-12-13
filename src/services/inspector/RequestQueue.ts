export class CanceledError extends Error {
  constructor() {
    super('Request canceled');
    this.name = 'CanceledError';
  }
}

export interface RunOptions {
  /** Ahead of every waiting task, whatever its group. */
  front?: boolean;
  /** Behind the group's other waiting tasks. */
  deferred?: boolean;
}

/** A group's waiting tasks and the slot time it has used. */
interface GroupState {
  tasks: QueuedTask[];
  deferred: QueuedTask[];
  /** Waiting front tasks of the group. */
  fronts: number;
  /** Slot time of the group's settled tasks, in ms. */
  usedMs: number;
  running: number;
  /** Start times of the running tasks, summed, so their elapsed time is `running * now - startedSum`. */
  startedSum: number;
}

interface QueuedTask {
  group: string;
  state: GroupState;
  run: (signal: AbortSignal) => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  controller: AbortController;
  startedAt: number;
}

const isActive = (state: GroupState) =>
  state.tasks.length + state.deferred.length + state.fronts + state.running > 0;

/**
 * Runs at most `concurrency` tasks at once. Front tasks go first. Otherwise a
 * free slot goes to the group that has used the slots for the least time, and
 * inside a group, its tasks run in the order they were queued, deferred ones
 * last. A group that starts or resumes queuing starts level with the least
 * served group still active, so it shares the slots from then on.
 * While paused, queued tasks wait and running ones finish. Canceling a group
 * aborts its running tasks and drops its queued ones; it starts level again.
 */
export class RequestQueue {
  private front: QueuedTask[] = [];
  private groups = new Map<string, GroupState>();
  private running = new Set<QueuedTask>();
  private paused = false;

  constructor(
    private readonly concurrency: number,
    private readonly now: () => number = () => performance.now(),
  ) {}

  run<T>(
    group: string,
    task: (signal: AbortSignal) => Promise<T>,
    { front = false, deferred = false }: RunOptions = {},
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const state = this.activate(group);
      const queued: QueuedTask = {
        group,
        state,
        run: task,
        resolve: resolve as (value: unknown) => void,
        reject,
        controller: new AbortController(),
        startedAt: 0,
      };
      if (front) {
        this.front.unshift(queued);
        state.fronts++;
      } else if (deferred) state.deferred.push(queued);
      else state.tasks.push(queued);
      this.next();
    });
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    this.next();
  }

  isPaused(): boolean {
    return this.paused;
  }

  cancelGroup(group: string): void {
    this.front = this.front.filter(task => {
      if (task.group !== group) return true;
      task.reject(new CanceledError());
      return false;
    });
    const state = this.groups.get(group);
    if (state) {
      [...state.tasks, ...state.deferred].forEach(task => task.reject(new CanceledError()));
      // Running tasks keep their own reference until they settle
      this.groups.delete(group);
    }
    this.running.forEach(task => {
      if (task.group === group) task.controller.abort();
    });
  }

  get size(): { queued: number; running: number } {
    let queued = this.front.length;
    this.groups.forEach(state => { queued += state.tasks.length + state.deferred.length; });
    return { queued, running: this.running.size };
  }

  private usedMs(state: GroupState, now: number): number {
    return state.usedMs + state.running * now - state.startedSum;
  }

  /** The group's state, raised to the least used time of the other active groups when it was idle. */
  private activate(group: string): GroupState {
    let state = this.groups.get(group);
    if (state && isActive(state)) return state;
    const now = this.now();
    let least = Infinity;
    this.groups.forEach((other, name) => {
      if (name !== group && isActive(other)) least = Math.min(least, this.usedMs(other, now));
    });
    if (!state) {
      state = { tasks: [], deferred: [], fronts: 0, usedMs: 0, running: 0, startedSum: 0 };
      this.groups.set(group, state);
    }
    if (least !== Infinity) state.usedMs = Math.max(state.usedMs, least);
    return state;
  }

  private take(): QueuedTask | undefined {
    const front = this.front.shift();
    if (front) {
      front.state.fronts--;
      return front;
    }
    const now = this.now();
    let picked: string | undefined;
    let least = Infinity;
    this.groups.forEach((state, group) => {
      if (state.tasks.length + state.deferred.length === 0) return;
      const used = this.usedMs(state, now);
      if (used < least) {
        least = used;
        picked = group;
      }
    });
    if (picked === undefined) return undefined;
    const state = this.groups.get(picked)!;
    // Last in map order, so groups with equal time take turns
    this.groups.delete(picked);
    this.groups.set(picked, state);
    return state.tasks.shift() ?? state.deferred.shift();
  }

  private next(): void {
    while (!this.paused && this.running.size < this.concurrency) {
      const task = this.take();
      if (!task) return;
      const { state } = task;
      task.startedAt = this.now();
      state.running++;
      state.startedSum += task.startedAt;
      this.running.add(task);
      let result: Promise<unknown>;
      try {
        result = task.run(task.controller.signal);
      } catch (error) {
        result = Promise.reject(error);
      }
      result
        .then(
          value => (task.controller.signal.aborted ? task.reject(new CanceledError()) : task.resolve(value)),
          error => task.reject(task.controller.signal.aborted ? new CanceledError() : error),
        )
        .finally(() => {
          state.running--;
          state.startedSum -= task.startedAt;
          state.usedMs += this.now() - task.startedAt;
          this.running.delete(task);
          this.next();
        });
    }
  }
}
