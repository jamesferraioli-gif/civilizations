# Skill catalogue

Every skill in the game, for review. This is the data in
`packages/rules/src/skills/catalogue.ts`. It is seeded into the `skills` table on every
deploy and served, unchanged, by `GET /api/skills`. To change a skill, edit that file and
deploy; this document is then regenerated from it.

## The rules that come from the design document

- **Hunting and gathering** is the starting skill: what a character does with no other
  skill. Nobody learns it and it costs nothing. It keeps its name in every era, and after
  the Stone Age it is an old skill like any other: 25% less output (1.5 food for a year's
  Work, against 4 for a new farmer). It gives no protection in a die-off.
- **Farming is free.** Nobody has gold in the Stone Age.
- **Every other skill costs 5 gold**, and each skill can be upgraded twice, for **15** and
  then **40** gold.
- A character holds **one skill at a time**. Learning another replaces it, back at level 1.
- The **first skill listed for an era is its gateway**. It can be learned one era early:
  that is how the next era is reached.
- A **gateway skill's safe band is wide**: an era cannot begin until a set share of the
  living hold its gateway skill (30% for Farming, a point more each era), so the band
  reaches well above that share. See `docs/era-tuning.md`.
- A skill from an earlier era keeps working at reduced output (25% less). A skill from an
  era the world has fallen back out of stops working until the era is regained.

## What each role does

| Role      | Food from Work | Labour from Build | Each level adds | Resilience at levels 1, 2, 3 |
| --------- | -------------- | ----------------- | --------------- | ---------------------------- |
| No skill  | x1             | x1                |                 | 0                            |
| Producer  | x1.5           | x1                | +0.15           | 0.4, 0.7, 1.0                |
| Builder   | x0.75          | x2                | +0.15           | 0.4, 0.7, 1.0                |
| Organiser | x0.75          | x1                | +0.15           | 0.4, 0.7, 1.0                |
| Protector | x0.75          | x1                | +0.15           | 0.6, 0.8, 1.0                |

A character with a level 3 skill that is relevant to what is killing people (its risk tags
include the cause) is half as likely to die as an unprepared one.

## Decided here, not in the design document

These are assumptions. Please change any that are wrong.

1. **Roles.** The design gives examples for 13 skills. The other 41 were assigned here.
2. **"Early Medicine"** in the Classical era is named **Medicine**, to match the design's
   own example of a Protector.
3. **Risk tags** for every skill: which die-offs and disasters it protects against.
4. **Safe bands.** Only Farming (20% to 60%, the design's example) and Hunting and gathering
   (at least 25%, in the Stone Age only) have a least share. Every other skill has only a
   most, by role, narrowing each era: producers from 50%, builders from 30%, organisers
   from 25%, protectors from 20%.
5. **Scholarly skills** (Writing, Philosophy, Scholarship, Natural science, Stellar
   cartography) double the holder's chance of a discovery when exploring, because the
   design says knowledge comes from "Explore actions and scholarly skills".
6. **Output numbers** in the table above are placeholders for the balance pass.
7. Organisers and Protectors do not yet raise stability or lower tolls for everyone: only
   their holder benefits. Those effects belong with eras and projects.

## The skills

### 1. Stone Age

| Skill                 | id                  | Role     | Cost | Safe band   | Risk tags | Notes          |
| --------------------- | ------------------- | -------- | ---- | ----------- | --------- | -------------- |
| Hunting and gathering | `hunting_gathering` | Producer | Free | 25% to 100% | famine    | Starting skill |

### 2. Agricultural

| Skill               | id                | Role     | Cost   | Safe band  | Risk tags       | Notes            |
| ------------------- | ----------------- | -------- | ------ | ---------- | --------------- | ---------------- |
| Farming             | `farming`         | Producer | Free   | 20% to 60% | famine, drought | Gateway. Food x2 |
| Herding             | `herding`         | Producer | 5 gold | 0% to 50%  | famine, drought |                  |
| Pottery and storage | `pottery_storage` | Builder  | 5 gold | 0% to 30%  | famine, flood   |                  |

### 3. Bronze Age

| Skill        | id             | Role      | Cost   | Safe band   | Risk tags        | Notes                   |
| ------------ | -------------- | --------- | ------ | ----------- | ---------------- | ----------------------- |
| Metalworking | `metalworking` | Builder   | 5 gold | 0% to 60.1% | conflict         | Gateway                 |
| Trade        | `trade`        | Organiser | 5 gold | 0% to 24%   | famine, systemic |                         |
| Writing      | `writing`      | Organiser | 5 gold | 0% to 24%   | systemic         | Scholarly: discovery x2 |

### 4. Iron Age

| Skill          | id               | Role      | Cost   | Safe band   | Risk tags          | Notes   |
| -------------- | ---------------- | --------- | ------ | ----------- | ------------------ | ------- |
| Blacksmithing  | `blacksmithing`  | Builder   | 5 gold | 0% to 60.2% | conflict, war      | Gateway |
| Warfare        | `warfare`        | Protector | 5 gold | 0% to 18.4% | conflict, war      |         |
| Administration | `administration` | Organiser | 5 gold | 0% to 23%   | conflict, systemic |         |

### 5. Classical

| Skill       | id            | Role      | Cost   | Safe band   | Risk tags         | Notes                   |
| ----------- | ------------- | --------- | ------ | ----------- | ----------------- | ----------------------- |
| Engineering | `engineering` | Builder   | 5 gold | 0% to 60.3% | flood, earthquake | Gateway                 |
| Law         | `law`         | Organiser | 5 gold | 0% to 22%   | conflict          |                         |
| Philosophy  | `philosophy`  | Organiser | 5 gold | 0% to 22%   | systemic          | Scholarly: discovery x2 |
| Medicine    | `medicine`    | Protector | 5 gold | 0% to 17.6% | plague            |                         |

### 6. Medieval

| Skill        | id             | Role      | Cost   | Safe band   | Risk tags         | Notes                   |
| ------------ | -------------- | --------- | ------ | ----------- | ----------------- | ----------------------- |
| Masonry      | `masonry`      | Builder   | 5 gold | 0% to 60.4% | earthquake, storm | Gateway                 |
| Guild crafts | `guild_crafts` | Producer  | 5 gold | 0% to 42%   | systemic          |                         |
| Scholarship  | `scholarship`  | Organiser | 5 gold | 0% to 21%   | plague, systemic  | Scholarly: discovery x2 |
| Chivalry     | `chivalry`     | Protector | 5 gold | 0% to 16.8% | conflict, war     |                         |

### 7. Renaissance and Exploration

| Skill           | id                | Role      | Cost   | Safe band   | Risk tags       | Notes                   |
| --------------- | ----------------- | --------- | ------ | ----------- | --------------- | ----------------------- |
| Navigation      | `navigation`      | Producer  | 5 gold | 0% to 60.5% | storm, famine   | Gateway                 |
| Printing        | `printing`        | Organiser | 5 gold | 0% to 20%   | systemic        |                         |
| Banking         | `banking`         | Organiser | 5 gold | 0% to 20%   | systemic        |                         |
| Natural science | `natural_science` | Organiser | 5 gold | 0% to 20%   | plague, climate | Scholarly: discovery x2 |

### 8. Industrial

| Skill             | id                  | Role     | Cost   | Safe band   | Risk tags       | Notes   |
| ----------------- | ------------------- | -------- | ------ | ----------- | --------------- | ------- |
| Manufacturing     | `manufacturing`     | Producer | 5 gold | 0% to 60.6% | systemic        | Gateway |
| Mining            | `mining`            | Producer | 5 gold | 0% to 38%   | earthquake      |         |
| Steam engineering | `steam_engineering` | Builder  | 5 gold | 0% to 24%   | systemic, flood |         |
| Public health     | `public_health`     | Builder  | 5 gold | 0% to 24%   | plague          |         |

### 9. Modern

| Skill           | id                | Role      | Cost   | Safe band   | Risk tags        | Notes   |
| --------------- | ----------------- | --------- | ------ | ----------- | ---------------- | ------- |
| Electricity     | `electricity`     | Builder   | 5 gold | 0% to 60.8% | storm, systemic  | Gateway |
| Mass production | `mass_production` | Producer  | 5 gold | 0% to 36%   | systemic, famine |         |
| Aviation        | `aviation`        | Organiser | 5 gold | 0% to 18%   | storm            |         |
| Nuclear physics | `nuclear_physics` | Protector | 5 gold | 0% to 14.4% | war              |         |

### 10. Information

| Skill          | id               | Role      | Cost   | Safe band   | Risk tags      | Notes   |
| -------------- | ---------------- | --------- | ------ | ----------- | -------------- | ------- |
| Computing      | `computing`      | Builder   | 5 gold | 0% to 60.9% | systemic       | Gateway |
| Networks       | `networks`       | Organiser | 5 gold | 0% to 17%   | systemic       |         |
| Biotechnology  | `biotechnology`  | Protector | 5 gold | 0% to 13.6% | plague, famine |         |
| Global finance | `global_finance` | Organiser | 5 gold | 0% to 17%   | systemic       |         |

### 11. Present

| Skill                   | id                        | Role      | Cost   | Safe band   | Risk tags                      | Notes   |
| ----------------------- | ------------------------- | --------- | ------ | ----------- | ------------------------------ | ------- |
| Artificial intelligence | `artificial_intelligence` | Organiser | 5 gold | 0% to 61%   | systemic                       | Gateway |
| Renewable energy        | `renewable_energy`        | Producer  | 5 gold | 0% to 32%   | climate                        |         |
| Spaceflight             | `spaceflight`             | Builder   | 5 gold | 0% to 21%   | climate, systemic              |         |
| Climate engineering     | `climate_engineering`     | Protector | 5 gold | 0% to 12.8% | climate, drought, flood, storm |         |

### 12. Near Future

| Skill               | id                    | Role      | Cost   | Safe band   | Risk tags         | Notes   |
| ------------------- | --------------------- | --------- | ------ | ----------- | ----------------- | ------- |
| Fusion power        | `fusion_power`        | Producer  | 5 gold | 0% to 61.1% | systemic, climate | Gateway |
| Robotics            | `robotics`            | Producer  | 5 gold | 0% to 30%   | systemic          |         |
| Genetic engineering | `genetic_engineering` | Protector | 5 gold | 0% to 12%   | plague, famine    |         |
| Orbital industry    | `orbital_industry`    | Builder   | 5 gold | 0% to 20%   | systemic          |         |

### 13. Interplanetary

| Skill              | id                   | Role     | Cost   | Safe band   | Risk tags         | Notes   |
| ------------------ | -------------------- | -------- | ------ | ----------- | ----------------- | ------- |
| Space colonisation | `space_colonisation` | Builder  | 5 gold | 0% to 61.2% | systemic, climate | Gateway |
| Closed ecosystems  | `closed_ecosystems`  | Producer | 5 gold | 0% to 28%   | famine            |         |
| Asteroid mining    | `asteroid_mining`    | Producer | 5 gold | 0% to 28%   | systemic          |         |
| Terraforming       | `terraforming`       | Builder  | 5 gold | 0% to 19%   | climate           |         |

### 14. Solar

| Skill                | id                     | Role      | Cost   | Safe band   | Risk tags          | Notes   |
| -------------------- | ---------------------- | --------- | ------ | ----------- | ------------------ | ------- |
| Stellar engineering  | `stellar_engineering`  | Builder   | 5 gold | 0% to 61.4% | systemic           | Gateway |
| Megastructures       | `megastructures`       | Builder   | 5 gold | 0% to 18%   | systemic           |         |
| Planetary governance | `planetary_governance` | Organiser | 5 gold | 0% to 13%   | conflict, systemic |         |
| Deep-space medicine  | `deep_space_medicine`  | Protector | 5 gold | 0% to 10.4% | plague             |         |

### 15. Interstellar

| Skill               | id                    | Role      | Cost   | Safe band   | Risk tags        | Notes                   |
| ------------------- | --------------------- | --------- | ------ | ----------- | ---------------- | ----------------------- |
| Interstellar travel | `interstellar_travel` | Builder   | 5 gold | 0% to 61.5% | systemic         | Gateway                 |
| Generation ships    | `generation_ships`    | Builder   | 5 gold | 0% to 17%   | famine, systemic |                         |
| Suspended animation | `suspended_animation` | Protector | 5 gold | 0% to 10%   | plague, famine   |                         |
| Stellar cartography | `stellar_cartography` | Organiser | 5 gold | 0% to 12%   | systemic         | Scholarly: discovery x2 |
