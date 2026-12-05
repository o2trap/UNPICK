"""Rewrite an ONNX graph's node list in a memory-aware topological order.

ONNX Runtime's default scheduler follows the stored node order, so ordering nodes greedily
(always run the ready node that adds the least live memory) keeps independent branches from
being expanded at once. Combined with head-wise attention in export_onnx.py this cuts HTDemucs'
peak browser memory from ~2.6 GB to ~1.2 GB (run the session with graphOptimizationLevel
"disabled" so the order and the fp16 weights are kept).

Usage: python reorder_graph.py <in.onnx> <out.onnx>
"""
import sys, heapq, numpy as np, onnx
from onnx import shape_inference
src, dst = sys.argv[1], sys.argv[2]
m = onnx.load(src)
mi = shape_inference.infer_shapes(m)
el = {1: 4, 10: 2, 7: 8, 6: 4, 9: 1, 11: 8}
size = {}
for vi in list(mi.graph.value_info) + list(mi.graph.output) + list(mi.graph.input):
    t = vi.type.tensor_type
    d = [x.dim_value for x in t.shape.dim]
    size[vi.name] = int(np.prod(d)) * el.get(t.elem_type, 4) if d and all(x > 0 for x in d) else 0
nodes = list(m.graph.node)
inits = {i.name for i in m.graph.initializer} | {i.name for i in m.graph.input}
producer = {o: i for i, n in enumerate(nodes) for o in n.output}
consumers = {}
for i, n in enumerate(nodes):
    for x in set(n.input):
        if x in producer: consumers.setdefault(x, set()).add(i)
indeg = [len({producer[x] for x in set(n.input) if x in producer}) for n in nodes]
remaining = {x: len(c) for x, c in consumers.items()}
ready = [i for i, d in enumerate(indeg) if d == 0]
order = []; done = set()
def cost(i):
    n = nodes[i]
    add = sum(size.get(o, 0) for o in n.output)
    free = sum(size.get(x, 0) for x in set(n.input) if x in remaining and remaining[x] == 1)
    return (add - free, i)
heap = [(cost(i), i) for i in ready]; heapq.heapify(heap)
while heap:
    c, i = heapq.heappop(heap)
    if i in done: continue
    if c != cost(i):  # stale priority
        heapq.heappush(heap, (cost(i), i)); continue
    done.add(i); order.append(i)
    n = nodes[i]
    for x in set(n.input):
        if x in remaining:
            remaining[x] -= 1
            for j in consumers.get(x, ()):  # costs of other consumers may change
                if j not in done and indeg[j] == 0: heapq.heappush(heap, (cost(j), j))
    succ = {j for o in n.output for j in consumers.get(o, ())}
    for j in succ:
        deps = {producer[x] for x in set(nodes[j].input) if x in producer}
        if deps <= done and j not in done:
            indeg[j] = 0; heapq.heappush(heap, (cost(j), j))
assert len(order) == len(nodes), (len(order), len(nodes))
del m.graph.node[:]
m.graph.node.extend([nodes[i] for i in order])
onnx.save(m, dst)
print("reordered", len(order), "nodes")
