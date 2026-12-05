"""Store the ONNX model's weights as float16 (with Cast-to-float32 nodes), halving download size.

The official HTDemucs checkpoints are themselves saved in float16, so for every weight that
round-trips exactly through float16 this is lossless. Weights that do not round-trip exactly
(e.g. constant-folded tensors) are left in float32. Computation stays float32.

The app runs the low-memory (v2) models with graph optimisation disabled, so the casts run at
inference time and the weights stay float16 in memory (~180 MB less than pre-cast float32).
Next step: reorder_graph.py.

Usage: python fp16_weights.py in.onnx out.onnx
"""
import sys

import numpy as np
import onnx
from onnx import helper, numpy_helper, TensorProto


def main():
    src, dst = sys.argv[1], sys.argv[2]
    model = onnx.load(src)
    g = model.graph
    new_inits, cast_nodes = [], []
    converted = kept = 0
    for init in g.initializer:
        arr = numpy_helper.to_array(init)
        if arr.dtype == np.float32 and arr.size >= 16:
            half = arr.astype(np.float16)
            if np.array_equal(half.astype(np.float32), arr):
                name16 = init.name + "__fp16"
                new_inits.append(numpy_helper.from_array(half, name16))
                cast_nodes.append(helper.make_node("Cast", [name16], [init.name], to=TensorProto.FLOAT,
                                                   name=init.name + "__cast"))
                converted += arr.nbytes
                continue
            kept += arr.nbytes
        new_inits.append(init)
    del g.initializer[:]
    g.initializer.extend(new_inits)
    nodes = list(g.node)
    del g.node[:]
    g.node.extend(cast_nodes + nodes)
    onnx.checker.check_model(model)
    onnx.save(model, dst)
    print(f"fp16: {converted/1e6:.1f} MB of fp32 weights stored as fp16; {kept/1e6:.1f} MB kept fp32")


if __name__ == "__main__":
    main()
