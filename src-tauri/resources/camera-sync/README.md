# Camera sync helper

Mac setup installs Pepper's bundled camera-sync helper into this folder.
`scripts/fetch-macos-media-tools.sh` writes the Python packages under
`python/` and copies FFmpeg/FFprobe into `bin/` so the Pepper process can
run sync without a separate user install.

The generated packages and copied media tools are not stored in Git.
