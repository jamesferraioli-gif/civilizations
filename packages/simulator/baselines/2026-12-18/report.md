# Balance report

Seed 42 · 1,000 worlds of up to 1000 years · 400 bots a world · ruleset `1b23294ee139` · engine `0e3819af8789`

**1 of 6 targets failed.**

## Targets

| Target | Result | Measured | Wanted |
| --- | --- | --- | --- |
| Cataclysms per 365 years | **PASS** | 2.35 (1950 in 302,853 years) | 2 to 3 |
| Extinction-level cataclysms | **PASS** | one every 2830.4 years (107 events; 95% interval 2379.5 to 3492.1) | one every 2920 years, within 25% |
| Prepared-to-unprepared death ratio | **FAIL** | 0.715 (prepared 13.2%, unprepared 18.5% a die-off year) | 0.4 to 0.6 |
| Present reached, no-regression control | **PASS** | year 292 (from 291 to 295 across 20 worlds) | year 270 to 330 |
| Worlds reaching Interstellar | **PASS** | 1.9% (19 of 1000) | 0.2% to 2% |
| Each era harder to reach than the last | **PASS** | no era easier than the one before | from era 4 on |

## How far worlds get

The share of worlds that ever reached each era, the share of those reaching the era before that got through to it, and the middle year it was first reached.

| Era | Reached | Got through from the era before | Middle year |
| --- | --- | --- | --- |
| 2 Agricultural | 100.0% | 100.0% | 12 |
| 3 Bronze Age | 99.9% | 99.9% | 27 |
| 4 Iron Age | 98.7% | 98.8% | 46 |
| 5 Classical | 96.6% | 97.9% | 69 |
| 6 Medieval | 93.4% | 96.7% | 97 |
| 7 Renaissance and Exploration | 86.9% | 93.0% | 128 |
| 8 Industrial | 81.8% | 94.1% | 163 |
| 9 Modern | 75.2% | 91.9% | 203 |
| 10 Information | 67.1% | 89.2% | 247 |
| 11 Present | 58.1% | 86.6% | 297 |
| 12 Near Future | 34.5% | 59.4% | 348 |
| 13 Interplanetary | 21.7% | 62.9% | 405 |
| 14 Solar | 11.2% | 51.6% | 466 |
| 15 Interstellar | 1.9% | 17.0% | 598 |

Worlds fell back an era 0.121 times each on average.

## World lifespans

Shortest 14 years, middle 299, nine in ten over by 470, longest 1000. 980 ended with nobody left alive; 20 were still going at year 1000.

    0-100          ############ 82
    100-200        ######################### 166
    200-300        ####################################### 261
    300-400        ######################################## 266
    400-500        ####################### 154
    500-600        ### 17
    600-700        ### 21
    700-800        # 8
    800-900        # 4
    900-1000       ### 21

What took the most in the final year of the worlds that ended:

| Cause | Worlds |
| --- | --- |
| attrition | 616 |
| wipe out | 311 |
| great flood | 14 |
| ice age | 12 |
| megadrought | 10 |
| meteor impact | 10 |
| volcanic winter | 6 |
| plague | 1 |

## Die-off tolls

The share of the living each die-off took, by what brought it on.

| Trigger | Die-offs | Mean | Median | p10 | p90 | Largest |
| --- | --- | --- | --- | --- | --- | --- |
| density | 5406 | 7.2% | 7.1% | 4.8% | 9.7% | 13.5% |
| era transition | 9358 | 28.4% | 26.8% | 17.2% | 41.6% | 64.3% |
| food shortage or surplus | 240 | 6.2% | 6.1% | 3.9% | 8.3% | 16.0% |
| skill out of band | 57196 | 12.7% | 12.7% | 8.6% | 16.8% | 18.2% |

density:

    0.0-7.5%       ######################################## 3119
    7.5-15.0%      ############################# 2287
    15.0-22.5%      0
    22.5-30.0%      0
    30.0-37.5%      0
    37.5-45.0%      0
    45.0-52.5%      0
    52.5-60.0%      0
    60.0-67.5%      0
    67.5-75.0%      0

era transition:

    0.0-7.5%        0
    7.5-15.0%      ###### 476
    15.0-22.5%     ################################ 2377
    22.5-30.0%     ######################################## 2996
    30.0-37.5%     ######################## 1826
    37.5-45.0%     ############### 1111
    45.0-52.5%     ##### 379
    52.5-60.0%     ## 182
    60.0-67.5%     . 11
    67.5-75.0%      0

food shortage or surplus:

    0.0-7.5%       ######################################## 197
    7.5-15.0%      ######## 41
    15.0-22.5%     . 2
    22.5-30.0%      0
    30.0-37.5%      0
    37.5-45.0%      0
    45.0-52.5%      0
    52.5-60.0%      0
    60.0-67.5%      0
    67.5-75.0%      0

skill out of band:

    0.0-7.5%       . 115
    7.5-15.0%      ######################################## 41267
    15.0-22.5%     ############### 15814
    22.5-30.0%      0
    30.0-37.5%      0
    37.5-45.0%      0
    45.0-52.5%      0
    52.5-60.0%      0
    60.0-67.5%      0
    67.5-75.0%      0

## Cataclysms

1,950 in 302,853 simulated years: 2.35 per 365 years.

| Tier | Strikes | Mean toll | Median | p10 | p90 | Largest |
| --- | --- | --- | --- | --- | --- | --- |
| extinction | 107 | 50.3% | 50.7% | 25.1% | 71.2% | 76.7% |
| major | 475 | 19.1% | 19.5% | 7.9% | 29.2% | 32.9% |
| minor | 1368 | 6.2% | 6.3% | 2.6% | 9.6% | 11.0% |

## Who dies

Counted only in years with a die-off or a cataclysm, among bots alive when that year began, so every kind faced the same events.

| Bot | Alive in those years | Died | Rate |
| --- | --- | --- | --- |
| prepared | 10,584,757 | 1,398,959 | 13.22% |
| follower | 10,495,144 | 1,581,596 | 15.07% |
| unprepared | 3,859,978 | 713,074 | 18.47% |
| lazy | 1,301,636 | 239,110 | 18.37% |

Prepared to unprepared: 0.715.

## Era timing when nothing goes wrong

20 control worlds: no die-offs, cataclysms, collapses or breaks, and every bot prepared. 0 fell back an era.

| Era | First reached (middle) | Earliest | Latest |
| --- | --- | --- | --- |
| 2 Agricultural | 11 | 10 | 14 |
| 3 Bronze Age | 26 | 25 | 29 |
| 4 Iron Age | 45 | 44 | 48 |
| 5 Classical | 68 | 67 | 71 |
| 6 Medieval | 95 | 94 | 98 |
| 7 Renaissance and Exploration | 126 | 125 | 129 |
| 8 Industrial | 161 | 160 | 164 |
| 9 Modern | 200 | 199 | 203 |
| 10 Information | 243 | 242 | 246 |
| 11 Present | 292 | 291 | 295 |
| 12 Near Future | 343 | 342 | 346 |
| 13 Interplanetary | 398 | 397 | 401 |
| 14 Solar | 457 | 456 | 460 |
| 15 Interstellar | 520 | 519 | 523 |
