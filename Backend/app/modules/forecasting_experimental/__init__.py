"""
EXPERIMENTAL forecasting code. Isolated from production.

Nothing here is imported by the app, the prediction module, the alerts or any router. It writes no database and
no production artifact. Everything is labelled with what it forecasts: this package forecasts MODELLED (GloFAS)
river DISCHARGE at nine model cells. It does not forecast river water level: no water-level history exists.
"""
