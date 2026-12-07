/**
 * Demo only. The planner on this same address saves the open trip and its preferences in
 * localStorage under "trip-planner:". This keeps the demo trip out of there: the page writes none
 * of those keys and ignores saves from other tabs. Import it before anything from the store.
 */
const PREFIX = 'trip-planner:';
const setItem = Storage.prototype.setItem;
const removeItem = Storage.prototype.removeItem;

Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
  if (!key.startsWith(PREFIX)) setItem.call(this, key, value);
};
Storage.prototype.removeItem = function (this: Storage, key: string) {
  if (!key.startsWith(PREFIX)) removeItem.call(this, key);
};
window.addEventListener(
  'storage',
  (e) => {
    if (e.key?.startsWith(PREFIX)) e.stopImmediatePropagation();
  },
  true,
);

export {};
