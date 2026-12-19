# CarbonCloud

Interactive tool that estimates the **annual operational carbon emissions of cloud ML GPU instances** (AWS, GCP, Azure, 2020–2025) for any country, using real historical grid carbon intensity.

Developed by Muhammad Umer at the DATAMOVE team, LIG, Grenoble (supervisor: Christophe Cérin).

**Live demo:** https://umersivia.github.io/carboncloud/

## The problem

Each GPU generation delivers more computation per watt, yet the power drawn by a full cloud instance keeps rising. Across the 24 instances studied, efficiency (dense INT8 TOPS/W) doubles every ~2.5 years — slower than Koomey's Law (18 months) — while total TOPS per instance doubles every ~1.6 years. As a result, annual emissions of four AWS instances grew by 138 % (2020 → 2025) even though carbon per TOPS improved threefold. Where an instance runs matters as much as which GPU it has, which is what this tool lets you explore.

## How to use

1. Choose a **cloud provider**, then a **launch year**, then an **instance** (the GPU chip, count, TDP and PUE are shown).
2. Click a **country** on the map.
3. The tool shows the mean grid carbon intensity over the 12 months after the instance's launch, and the resulting annual CO₂e at 100 % and 50 % load, plus kgCO₂e per TOPS.

## Method

```
E [tCO2e/yr] = P [kW] × PUE × U × 8,760 h × CI [kgCO2e/kWh] / 1,000
```

- `P` = number of GPUs × TDP per GPU / 1,000 (GPU power only; CPU, memory and networking are not counted).
- `PUE` per provider: AWS 1.15 (AWS Sustainability Report 2023, applied to all years); GCP 1.10 for 2020–2023 and 1.09 for 2024–2025 (Google fleet-wide trailing-twelve-month PUE); Azure 1.16 (Microsoft global fleet average FY24, assumed for all years).
- `U` = utilisation (1.0 and 0.5).
- `CI` = arithmetic mean of 12 monthly samples (15th of each month, 12:00 UTC, starting in the launch month) from the Electricity Maps API, using the **direct** emission factor (combustion at the power plant only; no life-cycle emissions). Countries with several zone codes use a representative zone (e.g. US → US-MIDA-PJM); Russia averages RU-1, RU-2 and RU-AS (36 samples).
- Efficiency = dense INT8 TOPS ÷ TDP.

The 24 instances are in [`data/instances.json`](data/instances.json).

## Limitations

- TDP is used as a power proxy, not measured power; manufacturing (embodied) emissions are not included.
- Direct emission factors give low values for nuclear/hydro grids compared with life-cycle factors.
- One representative zone is used for large multi-zone countries.
- The PUE for Azure and AWS is a single published value applied to all years.
- Results depend on Electricity Maps data availability for a country and period.

## Architecture

```
Browser (GitHub Pages)  ──►  Cloudflare Worker  ──►  Electricity Maps API
 index.html, data/            holds the API key         (key never reaches the browser)
```

The page makes **one request per click** to the Worker, which makes the monthly API calls and returns the mean. The Worker only accepts the `/average` and `/zones` routes, validates its inputs, and only answers requests coming from the allowed origins.

## Use or modify the code

The live demo needs no setup. To run a copy locally, clone the repository and serve it on port 8000:

```bash
python3 -m http.server 8000      # then open http://localhost:8000
```

The page uses the hosted API service, so no key is needed. You can change the code, the instances in `data/instances.json`, or the interface freely.

### Hosting your own copy (optional)

The hosted service only answers requests from this project's page and from `localhost:8000`. If you publish your own copy on another address, deploy your own Worker with your own [Electricity Maps](https://www.electricitymaps.com/) key:

```bash
cd worker
npm install
npx wrangler login
# edit wrangler.toml: ALLOWED_ORIGINS = "https://<your-site>"
npx wrangler secret put EM_API_KEY      # paste your key when prompted
npx wrangler deploy                     # prints your Worker URL
```

Then set `WORKER_URL` at the top of the script in `index.html` to that URL. For local Worker development copy `worker/.dev.vars.example` to `worker/.dev.vars` (git-ignored) and run `npx wrangler dev`.

**Never commit an API key.** `.dev.vars` and `.env` are in `.gitignore`.

## License

MIT — see [LICENSE](LICENSE).

## Data sources

NVIDIA / AMD datasheets (INT8 TOPS, TDP), cloud-provider instance pages, AWS Sustainability Report 2023, Google data-centre efficiency page, Microsoft data-centre efficiency page, Electricity Maps (grid carbon intensity; data from [electricitymaps.com](https://www.electricitymaps.com/), used under its terms of service).
