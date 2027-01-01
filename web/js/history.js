/* Lightweight bounded Undo/Redo snapshot stack per workspace scope */

export class HistoryStack {
  constructor(limit = 40) {
    this.limit = limit;
    this.past = [];
    this.future = [];
  }

  clear() {
    this.past = [];
    this.future = [];
  }

  push(snapshot) {
    if (!snapshot) return;
    const raw = JSON.stringify(snapshot);
    if (this.past.length && this.past[this.past.length - 1] === raw) return;
    this.past.push(raw);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }

  canUndo() {
    return this.past.length > 0;
  }

  canRedo() {
    return this.future.length > 0;
  }

  undo(currentSnapshot) {
    if (!this.past.length) return null;
    if (currentSnapshot) this.future.push(JSON.stringify(currentSnapshot));
    return JSON.parse(this.past.pop());
  }

  redo(currentSnapshot) {
    if (!this.future.length) return null;
    if (currentSnapshot) this.past.push(JSON.stringify(currentSnapshot));
    return JSON.parse(this.future.pop());
  }
}
