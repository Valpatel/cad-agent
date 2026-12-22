**New**
- [Common issues](https://cad-agent.valpatel.com/docs/common-issues#try-it-a-rib-beside-a-screw-hole) has an interactive
  demo of the hole check: a rib beside a countersunk or counterbored screw hole, in 3D and in section, before and after
  the build order is fixed. The material inside the hole is highlighted, with the row `cad-agent holes` gives. It
  says so when the check does not count an opening or lets a sliver pass (#104).
- `<cad-model>` can show meshes a page computes (`model` and `setMeshes()`) and can be turned with the arrow keys
  (the `keyboard` attribute). Pages that use `src` are unchanged (#104).
