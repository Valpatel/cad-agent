**Fixed**
- `cadagent.simulation.fea`: the FEA viewer, `render()` and `animate()` show the design peak on the surface on any mesh. A
  peak in an element that touches the surface with only a corner or an edge used to be missing from the triangles, so they
  read up to 3.4 % low in our tests, on Gmsh 4 as well as 5. The safety factor and the hot spots were always right.
  Pictures read slightly hotter: about a third to two thirds of the triangles rose in our tests, mostly by under 5 % on meshes fine
  enough for the shape (#963).
- `tools/resource_audit.py`: a Python dependency's licence, advisories and transitive packages are those of the newest release
  our range allows, not of the newest on PyPI. A range that no release satisfies is a high finding (#963).

**Changed**
- The FEA viewer, the default `render()` title and `animate()` say when the surface reads low, because the peak is inside the
  material or beside a clamp or load patch. A new export carries it as `failure.reads_low`, which lists `colours`, `elements` or both (#963).

**Projects must change**
- Export FEA viewer cases and redraw stress pictures again to get the corrected colours. An old case opened in the new viewer
  says when its surface reads low (#963).
