class Queue {
  _items = [];
  _head = 0;
  get length() {
    return this._items.length - this._head;
  }
  at(index) {
    return this._items[index < 0 ? this._items.length + index : this._head + index];
  }
  indexOf(item) {
    const index = this._items.indexOf(item, this._head);
    return index < 0 ? index : index - this._head;
  }
  push(item) {
    this._items.push(item);
  }
  shift() {
    if (this.length === 0) return undefined;
    const item = this._items[this._head];
    this._items[this._head++] = undefined;
    if (this._head * 2 >= this._items.length) {
      this._items = this._items.slice(this._head);
      this._head = 0;
    }
    return item;
  }
}
export default Queue;
