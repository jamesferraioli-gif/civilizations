# Balance report

Seed 42 · 1,000 worlds of up to 1000 years · 400 bots a world · ruleset `7120ebe28346` · engine `0e3819af8789`

**3 of 6 targets failed.**

## Targets

| Target | Result | Measured | Wanted |
| --- | --- | --- | --- |
| Cataclysms per 365 years | **PASS** | 2.354 (1893 in 293,555 years) | 2 to 3 |
| Extinction-level cataclysms | **PASS** | one every 2822.6 years (104 events; 95% interval 2367.6 to 3494.2) | one every 2920 years, within 25% |
| Prepared-to-unprepared death ratio | **FAIL** | 0.716 (prepared 13.2%, unprepared 18.4% a die-off year) | 0.4 to 0.6 |
| Present reached, no-regression control | **PASS** | year 292 (from 291 to 295 across 20 worlds) | year 270 to 330 |
| Worlds reaching Interstellar | **FAIL** | 2.6% (26 of 1000) | 0.2% to 2% |
| Each era harder to reach than the last | **FAIL** | easier: era 13 (66.5% after 60.4%) | from era 4 on |

## How far worlds get

The share of worlds that ever reached each era, the share of those reaching the era before that got through to it, and the middle year it was first reached.

| Era | Reached | Got through from the era before | Middle year |
| --- | --- | --- | --- |
| 2 Agricultural | 100.0% | 100.0% | 13 |
| 3 Bronze Age | 99.9% | 99.9% | 28 |
| 4 Iron Age | 98.4% | 98.5% | 47 |
| 5 Classical | 94.7% | 96.2% | 70 |
| 6 Medieval | 90.0% | 95.0% | 97 |
| 7 Renaissance and Exploration | 83.7% | 93.0% | 129 |
| 8 Industrial | 78.5% | 93.8% | 164 |
| 9 Modern | 71.8% | 91.5% | 204 |
| 10 Information | 63.6% | 88.6% | 247 |
| 11 Present | 53.8% | 84.6% | 297 |
| 12 Near Future | 32.5% | 60.4% | 349 |
| 13 Interplanetary | 21.6% | 66.5% | 406 |
| 14 Solar | 10.9% | 50.5% | 466 |
| 15 Interstellar | 2.6% | 23.9% | 608 |

Worlds fell back an era 0.103 times each on average.

## World lifespans

Shortest 14 years, middle 297, nine in ten over by 468, longest 1000. 982 ended with nobody left alive; 18 were still going at year 1000.

    0-100          ################# 108
    100-200        ############################ 173
    200-300        ######################################## 250
    300-400        ######################################## 249
    400-500        ######################## 149
    500-600        ## 15
    600-700        #### 23
    700-800        # 6
    800-900        # 5
    900-1000       #### 22

What took the most in the final year of the worlds that ended:

| Cause | Worlds |
| --- | --- |
| attrition | 595 |
| wipe out | 338 |
| ice age | 15 |
| great flood | 11 |
| megadrought | 9 |
| meteor impact | 8 |
| volcanic winter | 6 |

## Die-off tolls

The share of the living each die-off took, by what brought it on.

| Trigger | Die-offs | Mean | Median | p10 | p90 | Largest |
| --- | --- | --- | --- | --- | --- | --- |
| density | 5325 | 7.2% | 7.1% | 4.8% | 9.7% | 13.5% |
| era transition | 9091 | 28.2% | 26.6% | 17.0% | 41.4% | 62.4% |
| food shortage or surplus | 735 | 6.0% | 5.7% | 3.8% | 8.2% | 17.2% |
| skill out of band | 54871 | 12.7% | 12.7% | 8.6% | 16.8% | 18.5% |

density:

    0.0-7.5%       ######################################## 3065
    7.5-15.0%      ############################# 2260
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
    7.5-15.0%      ###### 469
    15.0-22.5%     ################################# 2410
    22.5-30.0%     ######################################## 2894
    30.0-37.5%     ######################## 1733
    37.5-45.0%     ############## 1048
    45.0-52.5%     ##### 354
    52.5-60.0%     ## 176
    60.0-67.5%     . 7
    67.5-75.0%      0

food shortage or surplus:

    0.0-7.5%       ######################################## 613
    7.5-15.0%      ######## 120
    15.0-22.5%     . 2
    22.5-30.0%      0
    30.0-37.5%      0
    37.5-45.0%      0
    45.0-52.5%      0
    52.5-60.0%      0
    60.0-67.5%      0
    67.5-75.0%      0

skill out of band:

    0.0-7.5%       . 126
    7.5-15.0%      ######################################## 39615
    15.0-22.5%     ############### 15130
    22.5-30.0%      0
    30.0-37.5%      0
    37.5-45.0%      0
    45.0-52.5%      0
    52.5-60.0%      0
    60.0-67.5%      0
    67.5-75.0%      0

## Cataclysms

1,893 in 293,555 simulated years: 2.354 per 365 years.

| Tier | Strikes | Mean toll | Median | p10 | p90 | Largest |
| --- | --- | --- | --- | --- | --- | --- |
| extinction | 104 | 46.7% | 49.7% | 4.2% | 72.3% | 75.5% |
| major | 468 | 17.6% | 19.4% | 0.0% | 29.3% | 32.7% |
| minor | 1321 | 5.8% | 6.1% | 0.0% | 9.7% | 11.0% |

## Who dies

Counted only in years with a die-off or a cataclysm, among bots alive when that year began, so every kind faced the same events.

| Bot | Alive in those years | Died | Rate |
| --- | --- | --- | --- |
| prepared | 10,205,095 | 1,342,037 | 13.15% |
| follower | 10,115,185 | 1,517,759 | 15.00% |
| unprepared | 3,715,205 | 682,438 | 18.37% |
| lazy | 1,251,946 | 229,485 | 18.33% |

Prepared to unprepared: 0.716.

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
