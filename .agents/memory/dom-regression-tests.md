---
name: DOM regression tests
description: Environment constraints for mounting real inputs and Radix controls in Node with JSDOM
---
Install JSDOM browser globals before dynamically importing React DOM. When mounting real Radix controls, also expose the DOM constructors they use rather than stubbing the controls.

**Why:** React DOM detects browser event support at import time; a late DOM setup can leave controlled input events ineffective. Radix Select additionally uses constructors such as HTMLFormElement and DocumentFragment that Node does not provide.

**How to apply:** For Node-based UI regressions, initialize and later restore the necessary globals, dynamically import the renderer afterward, and mount real controls so tests exercise their actual lifecycle.
