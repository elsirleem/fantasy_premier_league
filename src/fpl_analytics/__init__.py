"""FPL Analytics — weekly Fantasy Premier League data pipeline.

Modules
-------
fetch       : pulls raw data from the official FPL API
clean       : normalizes raw JSON into tidy pandas DataFrames
metrics     : value-pick analytics (points per million, form, etc.)
squad       : tracks a specific manager's team performance over the season
projections : fixture-adjusted expected points, captaincy and best XI
transfers   : free-transfer banking, selling prices and the transfer planner
leagues     : mini-league standings and the points race against rivals
seasons     : season-over-season trends and the per-season archive
powerbi     : star-schema CSV export for Power BI / Tableau / Excel
pipeline    : orchestrates fetch -> clean -> analyze -> export
"""

__version__ = "0.1.0"
