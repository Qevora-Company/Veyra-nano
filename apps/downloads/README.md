# App downloads

`worker.js` is the `veyra-downloads` Worker, live at `https://veyra-downloads.boykamel8989.workers.dev/<file>`. It is separate from the site, so a site deploy never touches the app files, and it stays reachable while the site is closed.

Cloudflare stores at most 25 MiB in one static file, so each package is stored as 24 MiB parts at `/p/<file>/00.bin`, `01.bin` and so on. The Worker joins them into one download and supports resuming.

To publish a new version:

1. Split each package into 24 MiB parts (`split -b 25165824 -d -a 2`) and put them in `p/<file>/` as `NN.bin`.
2. Update the sizes, part counts and SHA-256 values in `FILES`.
3. Deploy with static assets from the folder that holds `p/`, an `ASSETS` binding, `run_worker_first: true` and `html_handling: "none"`.
4. Update the sizes in the site's `platform/public/home.js`.
