/**
 * Immutable snapshot Undo/Redo stack for the Scenario Editor.
 */
export class EditorHistory<T> {
  private past: T[] = [];
  private future: T[] = [];
  private current: T;

  constructor(initial: T, private readonly maxDepth = 60) {
    this.current = structuredClone(initial);
  }

  get state(): T {
    return this.current;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  get depth(): { undo: number; redo: number } {
    return { undo: this.past.length, redo: this.future.length };
  }

  push(next: T): void {
    this.past.push(this.current);
    if (this.past.length > this.maxDepth) {
      this.past.shift();
    }
    this.current = structuredClone(next);
    this.future = [];
  }

  replace(next: T): void {
    this.current = structuredClone(next);
  }

  undo(): T | null {
    const previous = this.past.pop();
    if (previous === undefined) return null;
    this.future.push(this.current);
    this.current = previous;
    return structuredClone(this.current);
  }

  redo(): T | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(this.current);
    this.current = next;
    return structuredClone(this.current);
  }

  reset(initial: T): void {
    this.past = [];
    this.future = [];
    this.current = structuredClone(initial);
  }
}
