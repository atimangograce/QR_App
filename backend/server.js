require("dotenv").config();

const express = require("express");
const mysql = require("mysql2");
const cors = require("cors");
const app = express();
app.use(cors());
app.use(express.json());

const dbPassword = process.env.DB_PASSWORD;
if (!dbPassword) {
  console.error("DB_PASSWORD is missing. Set it in backend/.env.");
  process.exit(1);
}

const db = mysql.createConnection({
  host: process.env.DB_HOST || "localhost",
  user: process.env.DB_USER || "root",
  password: dbPassword,
  database: process.env.DB_NAME || "attendance_db",
});

db.connect((err) => {
  if (err) console.log("DB Error:", err);
  else console.log("Connected to MySQL ✅");
});

// Student scans -> Save to MySQL
app.post("/api/attendance", (req, res) => {
  const { student_name, reg_number, subject, date } = req.body;
  db.query(
    "INSERT INTO attendance (student_name, reg_number, subject, date) VALUES (?,?,?,?)",
    [student_name, reg_number, subject, date],
    (err, result) => {
      if (err) {
        return res.status(500).json({ success: false, error: err.message });
      }
      res.json({ success: true, message: "Saved to MySQL!" });
    },
  );
});

// Teacher views all attendance
app.get("/api/attendance", (req, res) => {
  db.query(
    "SELECT * FROM attendance ORDER BY scanned_at DESC",
    (err, results) => {
      if (err) {
        return res.status(500).json({ success: false, error: err.message });
      }
      res.json(results);
    },
  );
});

app.listen(3000, "0.0.0.0", () =>
  console.log("Backend running on port 3000 on all IPv4 interfaces 🚀"),
);
