# Workflow: code editor, Cline, repo, server

Cline edits files. You review, commit, and ship directly from code-server (CT103). Scripts deploy to the cluster nodes.

## Where things live
- Private repo: `/workspace/Homelab` on CT103 (local ZFS clone). Real values.
- Editor: code-server in CT103, behind the Authentik login.
- Public copy: `/workspace/Homelab/_public` (ignored by the private repo). Built by `scripts/make-public.sh`.
- LLM: Local GPU model (`llama-server` on `127.0.0.1:8082`) or localai-chat service.

## Steps
1. Edit. Open code-server, open Homelab, edit by hand or ask Cline. Do not edit `_public`.
2. Review: `git status --short`, then `git diff`. Check for secrets.
3. Commit and push private: run secret scan, commit, and push (`./scripts/ship.sh "message"`).
4. Deploy: `scripts/deploy-ct<N>.sh` copies the compose file and runs `docker compose up -d`. It never copies `.env`. For risky changes do the dry check first.
5. Host files: they are copies. Change the live file on the node, then run `scripts/pull-pve.sh`.
6. Public repo: run `scripts/make-public.sh`. Check the scans print only the known pi-hole line. Then push from `_public` with `git push --force -u origin main`. A public push cannot be undone.

## Cline setup
- Provider: OpenAI Compatible. Base URL: local model endpoint.
- Rules: `.clinerules` in the repo root is the starter prompt.
- Keep Cline auto update off. Update by choice.

## Cautions
- Dry check: copy the file as `compose.new`, run `docker compose -f compose.new config` and compare with the live file.
- Rollback: each deploy leaves `compose.yml.bak-gitops` on the CT.
