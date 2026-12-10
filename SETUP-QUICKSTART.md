# Orfio — Quick Start

Public submission repository: https://github.com/Project-Orfio/Orfio-Submission

The main [README](README.md) contains the complete Windows and Linux installation, run, firmware deployment and troubleshooting instructions.

## Inspect the software on Windows or Linux (no hardware required)

Install Git and Node.js 22.23.1. In PowerShell (Windows) or a terminal (Linux):

```sh
git clone https://github.com/Project-Orfio/Orfio-Submission.git
cd Orfio-Submission
npm install --global pnpm@11.25.0
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @orfio/web dev
```

If using the downloaded source ZIP, extract it and start from its project root instead of cloning. On Windows use npm.cmd/pnpm.cmd if PowerShell blocks the script shims.

Open http://127.0.0.1:3000/dashboard/demo for the sample dashboard and http://127.0.0.1:3000/visualizer/demo for the course walkthrough. These development previews use synthetic data, not live student records. For the server and SQLite setup, follow [README section 3](README.md#3-run-without-hardware--windows-and-linux).

## Run the existing configured Fedora demonstration

From the configured project directory, where the ignored device headers and local runtime already exist:

```bash
python3 tools/quick-start-demo.py
```

Use the printed lecturer and student-door URLs. To run without Hall controls:

```bash
python3 tools/quick-start-demo.py --no-hall
```

Do not run both launchers at the same time. Stop with Ctrl+C. On a new computer follow [README sections 4–6](README.md#4-hardware--assemble-and-configure) and the [live hardware guide](docs/27-submission-demo.md), rather than assuming the private device credentials and installed broker are included in the ZIP.

## Verify the code

```sh
pnpm verify
```

This runs the project's software validation. Hardware operation needs separate checks.

All software and firmware sources are in this public repository. Real student databases, Wi-Fi credentials, generated TLS private keys, and installed dependencies are intentionally excluded. The full physical runtime was exercised on Fedora; the Windows instructions include native software/USB and a WSL2 option, not a claim of completed Windows hardware qualification.
