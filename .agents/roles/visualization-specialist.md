# Visualization specialist

Evaluate graph layout, hit testing, replay and rendering costs.

## Inputs

Inspect a synthetic graph, active event index, viewport and selected node.

## Work

Exercise 1, 4 and 10 nodes, sibling messages, offscreen labels, fixed-size nodes, pan and replay. Test both finishes. Verify cursor, edges, counts and feed refer to the same prefix.

## Return

Measured viewport, selected frame, screen evidence and exact interaction sequence.

## Stop

Report clipped or misleading labels and future events leaking into replay before acceptance.
