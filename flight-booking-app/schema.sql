-- 60K and More — SQLite schema.
-- Reference data (airports, airlines, fleet) is seeded once by server.py.
-- Bookings are written by the app whenever a booking is confirmed.

CREATE TABLE IF NOT EXISTS airports (
  code        TEXT PRIMARY KEY,
  city        TEXT NOT NULL,
  name        TEXT NOT NULL,
  country     TEXT NOT NULL,
  lat         REAL NOT NULL,
  lon         REAL NOT NULL,
  avg_temp_f  REAL NOT NULL,
  temp_swing  REAL NOT NULL,
  rain_chance REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS airlines (
  code          TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  color         TEXT NOT NULL,
  international INTEGER NOT NULL CHECK (international IN (0, 1))
);

CREATE TABLE IF NOT EXISTS airline_fleet (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  airline_code TEXT NOT NULL REFERENCES airlines(code) ON DELETE CASCADE,
  model        TEXT NOT NULL,
  family       TEXT NOT NULL,
  range        TEXT NOT NULL CHECK (range IN ('regional', 'narrow', 'wide'))
);

-- A scheduled flight (route + airline + timing), operating daily. The app
-- turns a row here into a bookable instance for whatever date the user
-- searches, layering date-specific pricing/weather on top at request time.
CREATE TABLE IF NOT EXISTS flights (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  flight_number   TEXT NOT NULL,
  origin          TEXT NOT NULL REFERENCES airports(code),
  destination     TEXT NOT NULL REFERENCES airports(code),
  airline_code    TEXT NOT NULL REFERENCES airlines(code),
  aircraft_model  TEXT NOT NULL,
  depart_minutes  INTEGER NOT NULL,
  duration        INTEGER NOT NULL,
  stops           INTEGER NOT NULL DEFAULT 0,
  stop_airports   TEXT,
  base_price      REAL NOT NULL,
  seats_available INTEGER NOT NULL DEFAULT 9
);

CREATE TABLE IF NOT EXISTS bookings (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  ref           TEXT UNIQUE NOT NULL,
  trip_type     TEXT NOT NULL,
  booked_at     TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  contact_phone TEXT NOT NULL,
  total         REAL NOT NULL
);

-- Airline name/color are denormalized here (captured at booking time) so a
-- confirmed booking's receipt never changes even if the airlines table does.
CREATE TABLE IF NOT EXISTS booking_legs (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id     INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  leg_key        TEXT NOT NULL,
  origin         TEXT NOT NULL,
  destination    TEXT NOT NULL,
  date           TEXT NOT NULL,
  airline_code   TEXT NOT NULL,
  airline_name   TEXT NOT NULL,
  airline_color  TEXT NOT NULL,
  flight_number  TEXT NOT NULL,
  aircraft_model TEXT NOT NULL,
  depart_minutes INTEGER NOT NULL,
  arrive_minutes INTEGER NOT NULL,
  next_day       INTEGER NOT NULL,
  duration       INTEGER NOT NULL,
  stops          INTEGER NOT NULL,
  fare_label     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS passengers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  type       TEXT NOT NULL CHECK (type IN ('Adult', 'Child'))
);

CREATE TABLE IF NOT EXISTS leg_seats (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_leg_id  INTEGER NOT NULL REFERENCES booking_legs(id) ON DELETE CASCADE,
  passenger_id    INTEGER NOT NULL REFERENCES passengers(id) ON DELETE CASCADE,
  seat_label      TEXT NOT NULL
);
