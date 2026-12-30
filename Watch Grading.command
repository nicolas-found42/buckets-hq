#!/bin/zsh
# Double-click to follow the reference grader. Closing the viewer never stops the job.
cd "${0:A:h}" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
exec node hq.mjs watch-grading
