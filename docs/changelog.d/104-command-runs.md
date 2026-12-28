**New**
- Every `cad-agent` command has a recorded run on the site: the exact command on an example in the repository and what it really printed ([Commands, run for real](https://cad-agent.valpatel.com/docs/command-runs)). A command's details in the catalogue link to it, and `catalog.json` has it as `run`; `demo` is never null for a tool. The site build fails when a command has no run, and a test fails when a command prints something else than its page says (#104).

**Fixed**
- The site: a link to a heading low on a page with many code blocks lands on that heading. The copy buttons made the page taller after the browser had jumped; blocks now have their final height from the start (#104).
