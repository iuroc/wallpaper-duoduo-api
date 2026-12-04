import { svg } from "./dom.js";

const PATHS = {
  home: "<path d=\"M3 10.7 12 3l9 7.7\"/><path d=\"M5.5 9.5V21h13V9.5\"/><path d=\"M9.5 21v-6h5v6\"/>",
  grid: "<rect x=\"3\" y=\"3\" width=\"7.5\" height=\"7.5\" rx=\"1\"/><rect x=\"13.5\" y=\"3\" width=\"7.5\" height=\"7.5\" rx=\"1\"/><rect x=\"3\" y=\"13.5\" width=\"7.5\" height=\"7.5\" rx=\"1\"/><rect x=\"13.5\" y=\"13.5\" width=\"7.5\" height=\"7.5\" rx=\"1\"/>",
  layers: "<path d=\"m12 3 9 5-9 5-9-5 9-5Z\"/><path d=\"m3.5 12.5 8.5 4.8 8.5-4.8\"/><path d=\"m3.5 16.8 8.5 4.7 8.5-4.7\"/>",
  search: "<circle cx=\"11\" cy=\"11\" r=\"7\"/><path d=\"m20 20-4.2-4.2\"/>",
  heart: "<path d=\"M20.8 5.8a5.2 5.2 0 0 0-7.4 0L12 7.2l-1.4-1.4a5.2 5.2 0 0 0-7.4 7.4L12 22l8.8-8.8a5.2 5.2 0 0 0 0-7.4Z\"/>",
  "heart-fill": "<path fill=\"currentColor\" stroke=\"none\" d=\"M20.8 5.8a5.2 5.2 0 0 0-7.4 0L12 7.2l-1.4-1.4a5.2 5.2 0 0 0-7.4 7.4L12 22l8.8-8.8a5.2 5.2 0 0 0 0-7.4Z\"/>",
  "arrow-left": "<path d=\"M19 12H5\"/><path d=\"m11 18-6-6 6-6\"/>",
  "arrow-right": "<path d=\"M5 12h14\"/><path d=\"m13 6 6 6-6 6\"/>",
  "arrow-up-right": "<path d=\"M7 17 17 7\"/><path d=\"M8 7h9v9\"/>",
  close: "<path d=\"M6 6l12 12\"/><path d=\"M18 6 6 18\"/>",
  download: "<path d=\"M12 3v12\"/><path d=\"m7 10 5 5 5-5\"/><path d=\"M5 21h14\"/>",
  share: "<circle cx=\"18\" cy=\"5\" r=\"2.6\"/><circle cx=\"6\" cy=\"12\" r=\"2.6\"/><circle cx=\"18\" cy=\"19\" r=\"2.6\"/><path d=\"m8.4 10.8 7.2-4.2\"/><path d=\"m8.4 13.2 7.2 4.2\"/>",
  info: "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M12 11v6\"/><path d=\"M12 7.5h.01\"/>",
  play: "<path fill=\"currentColor\" stroke=\"none\" d=\"M8 5.5v13l11-6.5-11-6.5Z\"/>",
  sort: "<path d=\"M7 4v16\"/><path d=\"m3.5 16.5 3.5 3.5 3.5-3.5\"/><path d=\"M17 20V4\"/><path d=\"m13.5 7.5 3.5-3.5 3.5 3.5\"/>",
  image: "<rect x=\"3\" y=\"4\" width=\"18\" height=\"16\" rx=\"1.5\"/><circle cx=\"8.5\" cy=\"9.5\" r=\"1.5\"/><path d=\"m4 17 5-5 4 4 2.5-2.5L20 18\"/>",
  video: "<rect x=\"3\" y=\"5\" width=\"13\" height=\"14\" rx=\"1.5\"/><path d=\"m16 10 5-3v10l-5-3\"/>",
  refresh: "<path d=\"M20 11a8 8 0 1 0-1.2 5.2\"/><path d=\"M20 4v7h-7\"/>",
  sparkles: "<path d=\"m12 3 1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3Z\"/><path d=\"m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z\"/>",
  trash: "<path d=\"M4 7h16\"/><path d=\"M9 7V4h6v3\"/><path d=\"M6 7l1 14h10l1-14\"/><path d=\"M10 11v6\"/><path d=\"M14 11v6\"/>",
  check: "<path d=\"m4 12.5 5 5L20 6.5\"/>",
  "chevron-down": "<path d=\"m6 9 6 6 6-6\"/>",
  "chevron-right": "<path d=\"m9 6 6 6-6 6\"/>",
  shuffle: "<path d=\"M3 7h4l10 10h4\"/><path d=\"m18 4 3 3-3 3\"/><path d=\"M3 17h4l3-3\"/><path d=\"m14 10 3-3h4\"/><path d=\"m18 14 3 3-3 3\"/>",
  compass: "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"m15.5 8.5-2 5-5 2 2-5 5-2Z\"/>",
  eye: "<path d=\"M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>",
  clock: "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M12 7v5l3.5 2\"/>",
  menu: "<path d=\"M4 7h16\"/><path d=\"M4 12h16\"/><path d=\"M4 17h16\"/>",
  quote: "<path d=\"M9.5 6C6.5 7.2 5 9.7 5 13v5h5v-6H7.5c0-2 .7-3.3 2-4L9.5 6Z\"/><path d=\"M19.5 6C16.5 7.2 15 9.7 15 13v5h5v-6h-2.5c0-2 .7-3.3 2-4L19.5 6Z\"/>",
  expand: "<path d=\"M4 9V4h5\"/><path d=\"M20 9V4h-5\"/><path d=\"M4 15v5h5\"/><path d=\"M20 15v5h-5\"/>",
  wallpaper: "<path d=\"M4 4h16v16H4z\"/><path d=\"M4 15.5 9 11l4.5 4.5L16 13l4 4\"/><circle cx=\"9\" cy=\"8.5\" r=\"1.2\"/>",
  users: "<circle cx=\"9\" cy=\"8\" r=\"3.2\"/><path d=\"M2.8 20c.4-3.3 2.8-5.4 6.2-5.4s5.8 2.1 6.2 5.4\"/><path d=\"M16 5.2a3.2 3.2 0 0 1 0 5.6\"/><path d=\"M18 14.9c2.1.6 3.4 2.4 3.7 5.1\"/>",
};

export function icon(name, opts = {}) {
  return svg(PATHS[name] || PATHS.info, opts);
}
