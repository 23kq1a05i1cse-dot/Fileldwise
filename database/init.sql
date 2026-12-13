CREATE DATABASE IF NOT EXISTS crop_recommendation_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE crop_recommendation_db;

CREATE TABLE IF NOT EXISTS users (
  id INT NOT NULL AUTO_INCREMENT,
  email VARCHAR(254) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_email (email)
);

CREATE TABLE IF NOT EXISTS user_profiles (
  user_id INT NOT NULL,
  full_name VARCHAR(120) NULL,
  phone_number VARCHAR(32) NULL,
  photo_filename VARCHAR(48) NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  CONSTRAINT fk_user_profiles_user_id
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS prediction_history (
  id INT NOT NULL AUTO_INCREMENT,
  user_id INT NULL,
  nitrogen FLOAT NOT NULL,
  phosphorus FLOAT NOT NULL,
  potassium FLOAT NOT NULL,
  temperature FLOAT NOT NULL,
  humidity FLOAT NOT NULL,
  ph FLOAT NOT NULL,
  rainfall FLOAT NOT NULL,
  recommended_crop VARCHAR(64) NOT NULL,
  confidence FLOAT NOT NULL,
  season VARCHAR(32) NULL,
  location_name VARCHAR(255) NULL,
  state VARCHAR(100) NULL,
  district VARCHAR(100) NULL,
  latitude FLOAT NULL,
  longitude FLOAT NULL,
  weather_temperature_2m FLOAT NULL,
  weather_relative_humidity FLOAT NULL,
  weather_daily_precipitation_mm FLOAT NULL,
  weather_daily_precipitation_date DATE NULL,
  weather_current_time VARCHAR(64) NULL,
  weather_source VARCHAR(32) NULL,
  land_area FLOAT NULL,
  land_area_unit VARCHAR(16) NULL,
  predicted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX ix_prediction_history_predicted_at (predicted_at),
  INDEX ix_prediction_history_recommended_crop (recommended_crop),
  INDEX ix_prediction_history_user_id (user_id),
  CONSTRAINT fk_prediction_history_user_id
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
);
