import { memo } from "react";
import { Defs } from "./art/Defs";
import { Scenery } from "./art/Scenery";
import styles from "./house.module.css";
import { WORLD } from "./stage";

/**
 * Everything that stands still, on a layer of its own. The browser paints it once
 * and reuses the picture, where one shared drawing was repainted every frame.
 */
export const Backdrop = memo(function Backdrop() {
  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${WORLD.width} ${WORLD.height}`}
      className={`${styles.scene} ${styles.backdrop}`}
    >
      <Defs />
      <Scenery />
    </svg>
  );
});
