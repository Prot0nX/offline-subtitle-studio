/* Bounded immutable Undo/Redo snapshot stack */

export class HistoryStack<T> {
  private readonly limit: number;
  private past: string[] = [];
  private future: string[] = [];

  constructor(limit = 40) {
    this.limit = limit;
  }

  clear(): void {
    this.past = [];
    this.future = [];
  }

  push(snapshot: T | null | undefined): void {
    if (!snapshot) return;
    const raw = JSON.stringify(snapshot);
    if (this.past.length && this.past[this.past.length - 1] === raw) return;
    this.past.push(raw);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }

  canUndo(): boolean {
    return this.past.length > 0;
  }

  canRedo(): boolean {
    return this.future.length > 0;
  }

  undo(currentSnapshot: T | null | undefined): T | null {
    if (!this.past.length) return null;
    if (currentSnapshot) this.future.push(JSON.stringify(currentSnapshot));
    return JSON.parse(this.past.pop()!) as T;
  }

  redo(currentSnapshot: T | null | undefined): T | null {
    if (!this.future.length) return null;
    if (currentSnapshot) this.past.push(JSON.stringify(currentSnapshot));
    return JSON.parse(this.future.pop()!) as T;
  }
}
