"""
60K and More — Flask + SQLite backend.

Serves the static frontend (index.html, css/, js/) and a small JSON API that
the frontend uses for:
  - reference data: airports, airlines (with fleet)     [GET]
  - seeded flights: scheduled routes browsable/bookable [GET]
  - bookings ("My Trips"): list / create / cancel        [GET, POST, DELETE]

Search results merge these seeded flights with additional procedurally
generated ones (js/data.js) for variety on routes with no seed data.

Local dev:   python server.py            (binds 127.0.0.1:8532, debug on)
Production:  gunicorn server:app         (init_db() runs on import either way)
"""

import os
import sqlite3
from datetime import datetime, timezone

from flask import Flask, g, jsonify, request, send_from_directory

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "60kmore.db")
SCHEMA_PATH = os.path.join(BASE_DIR, "schema.sql")

app = Flask(__name__, static_folder=BASE_DIR, static_url_path="")


# ===================== DB connection helpers =====================

def get_db():
    if "db" not in g:
        g.db = sqlite3.connect(DB_PATH)
        g.db.row_factory = sqlite3.Row
        g.db.execute("PRAGMA foreign_keys = ON")
    return g.db


@app.teardown_appcontext
def close_db(_exc):
    db = g.pop("db", None)
    if db is not None:
        db.close()


# ===================== Schema + seed data =====================

# Transcribed from the frontend's former hardcoded js/data.js constants, so
# search/weather/aircraft behavior is unchanged — it just now originates from
# SQLite instead of being baked into the JS bundle.
AIRPORTS = [
    ("JFK", "New York", "John F. Kennedy Intl", "USA", 40.6, -73.8, 55, 25, 0.35),
    ("LAX", "Los Angeles", "Los Angeles Intl", "USA", 33.9, -118.4, 64, 10, 0.12),
    ("ORD", "Chicago", "O'Hare Intl", "USA", 41.9, -87.9, 50, 28, 0.32),
    ("SFO", "San Francisco", "San Francisco Intl", "USA", 37.6, -122.4, 58, 8, 0.25),
    ("MIA", "Miami", "Miami Intl", "USA", 25.8, -80.3, 77, 10, 0.45),
    ("SEA", "Seattle", "Seattle-Tacoma Intl", "USA", 47.4, -122.3, 52, 16, 0.48),
    ("DFW", "Dallas", "Dallas/Fort Worth Intl", "USA", 32.9, -97.0, 66, 22, 0.3),
    ("ATL", "Atlanta", "Hartsfield-Jackson Intl", "USA", 33.6, -84.4, 63, 20, 0.35),
    ("BOS", "Boston", "Logan Intl", "USA", 42.4, -71.0, 51, 26, 0.33),
    ("DEN", "Denver", "Denver Intl", "USA", 39.8, -104.7, 50, 24, 0.22),
    ("LHR", "London", "Heathrow", "UK", 51.5, -0.45, 52, 14, 0.42),
    ("CDG", "Paris", "Charles de Gaulle", "France", 49.0, 2.55, 53, 16, 0.36),
    ("FRA", "Frankfurt", "Frankfurt am Main", "Germany", 50.0, 8.57, 50, 18, 0.36),
    ("AMS", "Amsterdam", "Schiphol", "Netherlands", 52.3, 4.76, 51, 15, 0.44),
    ("DXB", "Dubai", "Dubai Intl", "UAE", 25.3, 55.36, 84, 16, 0.03),
    ("SIN", "Singapore", "Changi", "Singapore", 1.35, 103.99, 82, 2, 0.55),
    ("HND", "Tokyo", "Haneda", "Japan", 35.5, 139.78, 60, 20, 0.4),
    ("ICN", "Seoul", "Incheon Intl", "South Korea", 37.5, 126.45, 55, 26, 0.35),
    ("SYD", "Sydney", "Kingsford Smith", "Australia", -33.9, 151.18, 64, 10, 0.3),
    ("YYZ", "Toronto", "Pearson Intl", "Canada", 43.7, -79.63, 48, 26, 0.32),
    ("GRU", "São Paulo", "Guarulhos Intl", "Brazil", -23.4, -46.47, 66, 8, 0.4),
    ("MEX", "Mexico City", "Benito Juárez Intl", "Mexico", 19.4, -99.07, 64, 6, 0.3),
    ("JNB", "Johannesburg", "O.R. Tambo Intl", "South Africa", -26.2, 28.25, 63, 10, 0.35),
    ("DEL", "Delhi", "Indira Gandhi Intl", "India", 28.6, 77.1, 77, 20, 0.22),
]

# (code, name, color, international, fleet[(model, family, range), ...])
AIRLINES = [
    ("AA", "American Airlines", "#0078D2", 1, [
        ("Boeing 737-800", "737", "narrow"),
        ("Boeing 737 MAX 8", "737 MAX", "narrow"),
        ("Airbus A321neo", "A321neo", "narrow"),
        ("Airbus A319", "A319", "narrow"),
        ("Boeing 787-8", "787", "wide"),
        ("Boeing 787-9", "787", "wide"),
        ("Boeing 777-300ER", "777", "wide"),
    ]),
    ("DL", "Delta Air Lines", "#E01933", 1, [
        ("Airbus A220-300", "A220", "narrow"),
        ("Airbus A321neo", "A321neo", "narrow"),
        ("Boeing 737-900ER", "737", "narrow"),
        ("Boeing 757-200", "757", "narrow"),
        ("Airbus A330-900neo", "A330", "wide"),
        ("Boeing 767-300ER", "767", "wide"),
        ("Boeing 787-9", "787", "wide"),
    ]),
    ("UA", "United Airlines", "#005DAA", 1, [
        ("Boeing 737-800", "737", "narrow"),
        ("Boeing 737 MAX 9", "737 MAX", "narrow"),
        ("Airbus A320", "A320", "narrow"),
        ("Boeing 757-200", "757", "narrow"),
        ("Boeing 767-300ER", "767", "wide"),
        ("Boeing 777-200", "777", "wide"),
        ("Boeing 787-9", "787", "wide"),
        ("Boeing 787-10", "787", "wide"),
    ]),
    ("WN", "Southwest Airlines", "#304CB2", 0, [
        ("Boeing 737-700", "737", "narrow"),
        ("Boeing 737-800", "737", "narrow"),
        ("Boeing 737 MAX 8", "737 MAX", "narrow"),
    ]),
    ("B6", "JetBlue Airways", "#0033A0", 0, [
        ("Airbus A320", "A320", "narrow"),
        ("Airbus A321neo", "A321neo", "narrow"),
        ("Airbus A220-300", "A220", "narrow"),
    ]),
    ("AS", "Alaska Airlines", "#01426A", 0, [
        ("Boeing 737-800", "737", "narrow"),
        ("Boeing 737-900ER", "737", "narrow"),
        ("Boeing 737 MAX 9", "737 MAX", "narrow"),
        ("Airbus A320", "A320", "narrow"),
        ("Embraer E175", "E175", "regional"),
    ]),
    ("NK", "Spirit Airlines", "#8A6D1F", 0, [
        ("Airbus A319", "A319", "narrow"),
        ("Airbus A320", "A320", "narrow"),
        ("Airbus A320neo", "A320neo", "narrow"),
        ("Airbus A321neo", "A321neo", "narrow"),
    ]),
    ("F9", "Frontier Airlines", "#00563F", 0, [
        ("Airbus A319", "A319", "narrow"),
        ("Airbus A320neo", "A320neo", "narrow"),
        ("Airbus A321neo", "A321neo", "narrow"),
    ]),
    ("HA", "Hawaiian Airlines", "#5A2D81", 1, [
        ("Airbus A321neo", "A321neo", "narrow"),
        ("Airbus A330-200", "A330", "wide"),
        ("Boeing 787-9", "787", "wide"),
    ]),
    # Zuza's network mirrors Delta's reach (international=1), flying only its
    # own three-aircraft fleet — see the original data.js comment history.
    ("ZU", "Zuza Airways", "#9C6B00", 1, [
        ("Airbus A220-300", "A220", "narrow"),
        ("Airbus A321neo", "A321neo", "narrow"),
        ("Airbus A380", "A380", "wide"),
    ]),
]


# Seeded scheduled flights (recurring daily, dates are supplied by the
# search): (flight_number, origin, destination, airline_code, aircraft_model,
# depart_minutes, duration_minutes, stops, stop_airports, base_price, seats_available)
FLIGHTS = [
    ("AA100", "JFK", "LAX", "AA", "Boeing 737-800", 480, 330, 0, None, 220, 9),
    ("DL205", "JFK", "LAX", "DL", "Airbus A321neo", 630, 340, 0, None, 235, 6),
    ("UA310", "ORD", "SFO", "UA", "Boeing 737 MAX 9", 435, 255, 0, None, 198, 9),
    ("WN450", "ATL", "DFW", "WN", "Boeing 737-800", 540, 130, 0, None, 145, 9),
    ("AS220", "SEA", "DEN", "AS", "Boeing 737-900ER", 600, 150, 0, None, 165, 7),
    ("B6512", "BOS", "MIA", "B6", "Airbus A320", 700, 200, 0, None, 178, 9),
    ("AA742", "JFK", "LHR", "AA", "Boeing 787-9", 1250, 420, 0, None, 480, 9),
    ("DL120", "JFK", "LHR", "DL", "Boeing 767-300ER", 1290, 430, 0, None, 510, 9),
    ("ZU837", "JFK", "LHR", "ZU", "Airbus A380", 1200, 425, 0, None, 620, 9),
    ("UA88", "SFO", "HND", "UA", "Boeing 787-9", 1380, 660, 0, None, 890, 9),
    ("HA141", "LAX", "SYD", "HA", "Airbus A330-200", 1340, 930, 0, None, 750, 8),
    ("DL88", "ATL", "CDG", "DL", "Airbus A330-900neo", 1100, 500, 0, None, 540, 9),
    ("AA707", "MIA", "GRU", "AA", "Boeing 777-300ER", 1290, 480, 0, None, 460, 9),
    ("F9210", "DEN", "ORD", "F9", "Airbus A320neo", 390, 110, 0, None, 89, 9),
    ("NK330", "ORD", "MIA", "NK", "Airbus A321neo", 800, 190, 0, None, 95, 9),
]


def init_db():
    db = sqlite3.connect(DB_PATH)
    db.execute("PRAGMA foreign_keys = ON")
    with open(SCHEMA_PATH, "r", encoding="utf-8") as f:
        db.executescript(f.read())

    seeded = db.execute("SELECT COUNT(*) FROM airports").fetchone()[0]
    if seeded == 0:
        db.executemany(
            "INSERT INTO airports (code, city, name, country, lat, lon, avg_temp_f, temp_swing, rain_chance) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            AIRPORTS,
        )
        for code, name, color, international, fleet in AIRLINES:
            db.execute(
                "INSERT INTO airlines (code, name, color, international) VALUES (?, ?, ?, ?)",
                (code, name, color, international),
            )
            db.executemany(
                "INSERT INTO airline_fleet (airline_code, model, family, range) VALUES (?, ?, ?, ?)",
                [(code, model, family, rng) for model, family, rng in fleet],
            )
        db.commit()

    flights_seeded = db.execute("SELECT COUNT(*) FROM flights").fetchone()[0]
    if flights_seeded == 0:
        db.executemany(
            """INSERT INTO flights
               (flight_number, origin, destination, airline_code, aircraft_model,
                depart_minutes, duration, stops, stop_airports, base_price, seats_available)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            FLIGHTS,
        )
        db.commit()
    db.close()


# ===================== Static frontend =====================

@app.route("/")
def index():
    return send_from_directory(BASE_DIR, "index.html")


# ===================== Reference data API =====================

@app.route("/api/airports")
def api_airports():
    rows = get_db().execute("SELECT * FROM airports ORDER BY city").fetchall()
    return jsonify([
        {
            "code": r["code"],
            "city": r["city"],
            "name": r["name"],
            "country": r["country"],
            "lat": r["lat"],
            "lon": r["lon"],
            "avgTempF": r["avg_temp_f"],
            "tempSwing": r["temp_swing"],
            "rainChance": r["rain_chance"],
        }
        for r in rows
    ])


@app.route("/api/airlines")
def api_airlines():
    db = get_db()
    airlines = db.execute("SELECT * FROM airlines").fetchall()
    fleet_rows = db.execute("SELECT * FROM airline_fleet").fetchall()

    fleet_by_airline = {}
    for row in fleet_rows:
        fleet_by_airline.setdefault(row["airline_code"], []).append(
            {"model": row["model"], "family": row["family"], "range": row["range"]}
        )

    return jsonify([
        {
            "code": a["code"],
            "name": a["name"],
            "color": a["color"],
            "international": bool(a["international"]),
            "fleet": fleet_by_airline.get(a["code"], []),
        }
        for a in airlines
    ])


@app.route("/api/flights")
def api_flights():
    """Seeded scheduled flights for a route. The frontend combines these with
    the requested date to build bookable instances (pricing/weather/seat maps
    stay date-specific and are computed client-side)."""
    origin = request.args.get("origin", "").upper()
    destination = request.args.get("destination", "").upper()
    if not origin or not destination:
        return jsonify({"error": "origin and destination are required."}), 400

    rows = get_db().execute(
        "SELECT * FROM flights WHERE origin = ? AND destination = ?", (origin, destination)
    ).fetchall()
    return jsonify([
        {
            "flightNumber": r["flight_number"],
            "origin": r["origin"],
            "destination": r["destination"],
            "airlineCode": r["airline_code"],
            "aircraftModel": r["aircraft_model"],
            "departMinutes": r["depart_minutes"],
            "duration": r["duration"],
            "stops": r["stops"],
            "stopAirports": r["stop_airports"].split(",") if r["stop_airports"] else [],
            "basePrice": r["base_price"],
            "seatsAvailable": r["seats_available"],
        }
        for r in rows
    ])


# ===================== Bookings API ("My Trips") =====================

def _serialize_booking(db, booking_row):
    legs = db.execute(
        "SELECT * FROM booking_legs WHERE booking_id = ? ORDER BY id", (booking_row["id"],)
    ).fetchall()
    passengers = db.execute(
        "SELECT * FROM passengers WHERE booking_id = ? ORDER BY id", (booking_row["id"],)
    ).fetchall()

    leg_list = []
    for leg in legs:
        seats = db.execute(
            """SELECT p.name AS passenger_name, s.seat_label
               FROM leg_seats s JOIN passengers p ON p.id = s.passenger_id
               WHERE s.booking_leg_id = ? ORDER BY s.id""",
            (leg["id"],),
        ).fetchall()
        leg_list.append({
            "legKey": leg["leg_key"],
            "origin": leg["origin"],
            "destination": leg["destination"],
            "date": leg["date"],
            "airline": leg["airline_name"],
            "airlineCode": leg["airline_code"],
            "airlineColor": leg["airline_color"],
            "flightNumber": leg["flight_number"],
            "aircraft": leg["aircraft_model"],
            "departMinutes": leg["depart_minutes"],
            "arriveMinutes": leg["arrive_minutes"],
            "nextDay": bool(leg["next_day"]),
            "duration": leg["duration"],
            "stops": leg["stops"],
            "fareLabel": leg["fare_label"],
            "seats": [{"name": s["passenger_name"], "seat": s["seat_label"]} for s in seats],
        })

    return {
        "ref": booking_row["ref"],
        "tripType": booking_row["trip_type"],
        "bookedAt": booking_row["booked_at"],
        "contactEmail": booking_row["contact_email"],
        "total": booking_row["total"],
        "legs": leg_list,
        "passengers": [{"name": p["name"], "type": p["type"]} for p in passengers],
    }


@app.route("/api/bookings", methods=["GET"])
def list_bookings():
    db = get_db()
    rows = db.execute("SELECT * FROM bookings ORDER BY id DESC").fetchall()
    return jsonify([_serialize_booking(db, r) for r in rows])


@app.route("/api/bookings", methods=["POST"])
def create_booking():
    payload = request.get_json(force=True, silent=True)
    if not payload or not payload.get("ref"):
        return jsonify({"error": "Invalid booking payload."}), 400

    db = get_db()
    try:
        cur = db.execute(
            "INSERT INTO bookings (ref, trip_type, booked_at, contact_email, contact_phone, total) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (
                payload["ref"],
                payload.get("tripType", "oneway"),
                payload.get("bookedAt", datetime.now(timezone.utc).isoformat()),
                payload.get("contactEmail", ""),
                payload.get("contactPhone", ""),
                payload.get("total", 0),
            ),
        )
        booking_id = cur.lastrowid

        passenger_ids = []
        for p in payload.get("passengers", []):
            pcur = db.execute(
                "INSERT INTO passengers (booking_id, name, type) VALUES (?, ?, ?)",
                (booking_id, p.get("name", ""), p.get("type", "Adult")),
            )
            passenger_ids.append(pcur.lastrowid)

        for leg in payload.get("legs", []):
            lcur = db.execute(
                """INSERT INTO booking_legs
                   (booking_id, leg_key, origin, destination, date, airline_code, airline_name,
                    airline_color, flight_number, aircraft_model, depart_minutes, arrive_minutes,
                    next_day, duration, stops, fare_label)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    booking_id,
                    leg.get("legKey", "outbound"),
                    leg.get("origin", ""),
                    leg.get("destination", ""),
                    leg.get("date", ""),
                    leg.get("airlineCode", ""),
                    leg.get("airline", ""),
                    leg.get("airlineColor", "#767c92"),
                    leg.get("flightNumber", ""),
                    leg.get("aircraft", ""),
                    leg.get("departMinutes", 0),
                    leg.get("arriveMinutes", 0),
                    int(bool(leg.get("nextDay"))),
                    leg.get("duration", 0),
                    leg.get("stops", 0),
                    leg.get("fareLabel", ""),
                ),
            )
            booking_leg_id = lcur.lastrowid

            # seats[i] lines up positionally with payload.passengers[i] / passenger_ids[i]
            for i, seat in enumerate(leg.get("seats", [])):
                if i >= len(passenger_ids):
                    break
                db.execute(
                    "INSERT INTO leg_seats (booking_leg_id, passenger_id, seat_label) VALUES (?, ?, ?)",
                    (booking_leg_id, passenger_ids[i], seat.get("seat", "—")),
                )

        db.commit()
    except sqlite3.IntegrityError as exc:
        db.rollback()
        return jsonify({"error": str(exc)}), 409

    row = db.execute("SELECT * FROM bookings WHERE id = ?", (booking_id,)).fetchone()
    return jsonify(_serialize_booking(db, row)), 201


@app.route("/api/bookings/<ref>", methods=["DELETE"])
def delete_booking(ref):
    db = get_db()
    cur = db.execute("DELETE FROM bookings WHERE ref = ?", (ref,))
    db.commit()
    if cur.rowcount == 0:
        return jsonify({"error": "Booking not found."}), 404
    return jsonify({"deleted": ref})


# Runs on import too (not just "python server.py" directly), so a production
# WSGI server like `gunicorn server:app` also gets the schema created/seeded
# — gunicorn never executes the __main__ block below.
init_db()

if __name__ == "__main__":
    # use_reloader=False: keeps this to a single process, which matters for
    # tools that track/stop it by PID (Werkzeug's auto-reloader forks a child).
    # Local dev only — production should run via gunicorn (see README/DEPLOY.md).
    app.run(host="127.0.0.1", port=int(os.environ.get("PORT", 8532)), debug=True, use_reloader=False)
