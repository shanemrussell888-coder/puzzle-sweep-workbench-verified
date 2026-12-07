import { createRoot } from "react-dom/client";
import { Link } from "wouter";

// The production detail page only links back to the list, which unmounts it.
// Real router links here exercise parameter changes without that unmount.
const container = document.createElement("nav");
container.setAttribute("aria-label", "Puzzle transition test");
// Keep test-only links above the restored sticky sidebar/header.
Object.assign(container.style, {
  position: "fixed", top: "0", right: "0", zIndex: "1000", background: "white", color: "black",
});
document.body.append(container);
createRoot(container).render(
  <>
    <Link href="/puzzles/1">Open puzzle 1</Link>
    <Link href="/puzzles/160">Open puzzle 160</Link>
  </>,
);
