import { memo } from "react";
import { Facade } from "./art/Scenery";
import styles from "./house.module.css";

/** The front of the house, as two hinged halves. Shut on the home page, opens on a run. */
export const Front = memo(function Front({ opened }: { opened: boolean }) {
  return (["left", "right"] as const).map((side) => (
    <div key={side} className={`${styles.front} ${styles[side]} ${opened ? styles.open : ""}`}>
      <svg aria-hidden="true" viewBox={`${side === "left" ? 206 : 690} 60 484 597`}>
        <Facade />
      </svg>
    </div>
  ));
});

/** On a phone the house is wider than the screen, and the door is in the middle of it. */
export function centreOnDoor(scroller: HTMLElement | null) {
  if (scroller) scroller.scrollLeft = scroller.scrollWidth * 0.479 - scroller.clientWidth / 2;
}
