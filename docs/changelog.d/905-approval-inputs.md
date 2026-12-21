**Fixed**
- A section no longer keeps a new sign-off when its requirements, checks or evidence change. The CLI, packet, review bundle and site explain stale or missing inputs. Historical v1 decisions keep their original scope (#905).

**Projects must change**
- Run `cad-agent review-packet` again before the next section review, and start from a fresh review template. Packets rendered by earlier versions read as stale, and new submissions must use the `cad-agent.review/2` record. Existing v1 sign-offs stay valid for the geometry they covered and need no edits (#905).
