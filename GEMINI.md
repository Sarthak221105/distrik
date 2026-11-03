# Distrik Project Rules

## Git & Deployment Policy
- **NO DIRECT PUSH TO MAIN**: Never push directly to `main` or any production branch without explicit, direct approval from the user.
- **Push Safeguard**: Direct pushes to `main` are blocked by a git `pre-push` hook.
- **Workflow**: Create feature branches for new work, commit locally, and request user confirmation before pushing to remote or triggering deployments.

