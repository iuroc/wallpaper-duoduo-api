import { seedClasses } from "./catalog.js";
import { toast } from "./ui.js";

/** 手气不错：随机跳到一个分类里的随机公开标签。 */
export function toRandom() {
  const classes = seedClasses.filter(
    (cls) => !cls.isHot && (cls.labels || []).some((label) => !label.isAll && !label.hidden),
  );
  if (!classes.length) return;
  const cls = classes[Math.floor(Math.random() * classes.length)];
  const labels = (cls.labels || []).filter((label) => !label.isAll && !label.hidden);
  const label = labels[Math.floor(Math.random() * labels.length)];
  toast(`去「${cls.name} / ${label.name}」看看`);
  location.hash = `#/class/${cls.id}?label=${label.id}`;
}
