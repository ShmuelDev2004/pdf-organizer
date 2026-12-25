// השלמות לדפדפן הפנימי של טלפונים ישנים (אנדרואיד 10 בלי עדכונים: Chrome 74).
// חייב להיטען ראשון. את התחביר החדש Vite ממיר לבד, core-js משלים את פונקציות השפה, וכאן פונקציות של הדפדפן.
import 'core-js/stable';

Element.prototype.replaceChildren ??= function (this: Element, ...nodes: (Node | string)[]) {
  while (this.lastChild) this.lastChild.remove();
  this.append(...nodes);
};

Blob.prototype.arrayBuffer ??= function (this: Blob) {
  return new Response(this).arrayBuffer();
};
