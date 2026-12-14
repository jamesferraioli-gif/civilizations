# Balance report

Seed 42 · 1,000 worlds of up to 1000 years · 400 bots a world · ruleset `73d41e30ce0c` · engine `0e3819af8789`

**2 of 6 targets failed.**

## Targets

| Target | Result | Measured | Wanted |
| --- | --- | --- | --- |
| Cataclysms per 365 years | **PASS** | 2.384 (1969 in 301,466 years) | 2 to 3 |
| Extinction-level cataclysms | **PASS** | one every 2715.9 years (111 events; 95% interval 2289.9 to 3336.6) | one every 2920 years, within 25% |
| Prepared-to-unprepared death ratio | **FAIL** | 0.738 (prepared 13.8%, unprepared 18.7% a die-off year) | 0.4 to 0.6 |
| Present reached, no-regression control | **PASS** | year 292 (from 292 to 295 across 20 worlds) | year 270 to 330 |
| Worlds reaching Interstellar | **PASS** | 0.4% (4 of 1000) | 0.2% to 2% |
| Each era harder to reach than the last | **FAIL** | easier: era 13 (61.3% after 54.9%) | from era 4 on |

## How far worlds get

The share of worlds that ever reached each era, the share of those reaching the era before that got through to it, and the middle year it was first reached.

| Era | Reached | Got through from the era before | Middle year |
| --- | --- | --- | --- |
| 2 Agricultural | 100.0% | 100.0% | 12 |
| 3 Bronze Age | 99.8% | 99.8% | 27 |
| 4 Iron Age | 98.4% | 98.6% | 46 |
| 5 Classical | 96.3% | 97.9% | 70 |
| 6 Medieval | 93.1% | 96.7% | 97 |
| 7 Renaissance and Exploration | 86.6% | 93.0% | 129 |
| 8 Industrial | 81.8% | 94.5% | 164 |
| 9 Modern | 74.1% | 90.6% | 204 |
| 10 Information | 65.1% | 87.9% | 248 |
| 11 Present | 55.6% | 85.4% | 298 |
| 12 Near Future | 30.5% | 54.9% | 350 |
| 13 Interplanetary | 18.7% | 61.3% | 409 |
| 14 Solar | 7.7% | 41.2% | 471 |
| 15 Interstellar | 0.4% | 5.2% | 616 |

Worlds fell back an era 0.214 times each on average.

## World lifespans

Shortest 14 years, middle 299, nine in ten over by 472, longest 1000. 985 ended with nobody left alive; 15 were still going at year 1000.

    0-100          ########### 74
    100-200        ########################### 182
    200-300        #################################### 248
    300-400        ######################################## 272
    400-500        ###################### 152
    500-600        ### 18
    600-700        ## 13
    700-800        ## 13
    800-900        # 9
    900-1000       ### 19

What took the most in the final year of the worlds that ended:

| Cause | Worlds |
| --- | --- |
| attrition | 601 |
| wipe out | 314 |
| volcanic winter | 17 |
| great flood | 15 |
| ice age | 15 |
| megadrought | 12 |
| earthquake | 7 |
| meteor impact | 4 |

## Die-off tolls

The share of the living each die-off took, by what brought it on.

| Trigger | Die-offs | Mean | Median | p10 | p90 | Largest |
| --- | --- | --- | --- | --- | --- | --- |
| era transition | 9248 | 28.2% | 26.7% | 17.2% | 41.1% | 60.8% |
| food shortage or surplus | 143 | 6.5% | 6.2% | 3.9% | 8.7% | 17.7% |
| skill out of band | 56698 | 12.7% | 12.7% | 8.6% | 16.8% | 18.2% |

era transition:

    0.0-7.5%        0
    7.5-15.0%      ###### 475
    15.0-22.5%     ################################ 2373
    22.5-30.0%     ######################################## 2989
    30.0-37.5%     ######################### 1844
    37.5-45.0%     ############## 1057
    45.0-52.5%     #### 336
    52.5-60.0%     ## 170
    60.0-67.5%     . 4
    67.5-75.0%      0

food shortage or surplus:

    0.0-7.5%       ######################################## 109
    7.5-15.0%      ########### 30
    15.0-22.5%     # 4
    22.5-30.0%      0
    30.0-37.5%      0
    37.5-45.0%      0
    45.0-52.5%      0
    52.5-60.0%      0
    60.0-67.5%      0
    67.5-75.0%      0

skill out of band:

    0.0-7.5%       . 84
    7.5-15.0%      ######################################## 40969
    15.0-22.5%     ############### 15645
    22.5-30.0%      0
    30.0-37.5%      0
    37.5-45.0%      0
    45.0-52.5%      0
    52.5-60.0%      0
    60.0-67.5%      0
    67.5-75.0%      0

## Cataclysms

1,969 in 301,466 simulated years: 2.384 per 365 years.

| Tier | Strikes | Mean toll | Median | p10 | p90 | Largest |
| --- | --- | --- | --- | --- | --- | --- |
| extinction | 111 | 54.9% | 54.7% | 42.8% | 66.6% | 70.0% |
| major | 499 | 22.6% | 22.8% | 16.6% | 28.3% | 29.9% |
| minor | 1359 | 7.4% | 7.4% | 5.5% | 9.5% | 10.0% |

## Who dies

Counted only in years with a die-off or a cataclysm, among bots alive when that year began, so every kind faced the same events.

| Bot | Alive in those years | Died | Rate |
| --- | --- | --- | --- |
| prepared | 9,885,501 | 1,367,205 | 13.83% |
| follower | 9,800,356 | 1,519,186 | 15.50% |
| unprepared | 3,619,863 | 678,070 | 18.73% |
| lazy | 1,212,752 | 226,842 | 18.70% |

Prepared to unprepared: 0.738.

## Era timing when nothing goes wrong

20 control worlds: no die-offs, cataclysms, collapses or breaks, and every bot prepared. 0 fell back an era.

| Era | First reached (middle) | Earliest | Latest |
| --- | --- | --- | --- |
| 2 Agricultural | 11 | 11 | 14 |
| 3 Bronze Age | 26 | 26 | 29 |
| 4 Iron Age | 45 | 45 | 48 |
| 5 Classical | 68 | 68 | 71 |
| 6 Medieval | 95 | 95 | 98 |
| 7 Renaissance and Exploration | 126 | 126 | 129 |
| 8 Industrial | 161 | 161 | 164 |
| 9 Modern | 200 | 200 | 203 |
| 10 Information | 243 | 243 | 246 |
| 11 Present | 292 | 292 | 295 |
| 12 Near Future | 343 | 343 | 346 |
| 13 Interplanetary | 398 | 398 | 401 |
| 14 Solar | 457 | 457 | 460 |
| 15 Interstellar | 520 | 520 | 523 |
