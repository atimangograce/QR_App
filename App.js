import AsyncStorage from "@react-native-async-storage/async-storage";
import { CameraView, useCameraPermissions } from "expo-camera";
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import QRCode from "react-native-qrcode-svg";
const API_HOST = "172.31.0.159";
const API_URL = `http://${API_HOST}:3000/api/attendance`;
const normalizeRegNo = (regNo) =>
  String(regNo ?? "")
    .trim()
    .toLowerCase();
const isSameLocalDay = (value, referenceDate = new Date()) => {
  const date = new Date(value);
  return (
    !Number.isNaN(date.getTime()) &&
    date.getFullYear() === referenceDate.getFullYear() &&
    date.getMonth() === referenceDate.getMonth() &&
    date.getDate() === referenceDate.getDate()
  );
};
const formatLocalDate = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;

export default function App() {
  const [screen, setScreen] = useState("splash");
  const [students, setStudents] = useState([]);
  const [className, setClassName] = useState("ICT 101");
  const [teacherName, setTeacherName] = useState("");
  const [qrData, setQrData] = useState("");
  const [secondsLeft, setSecondsLeft] = useState(30);
  const [attendance, setAttendance] = useState([]);
  const [teacherAttendance, setTeacherAttendance] = useState({
    className: "",
    records: [],
  });
  const [attendanceLoadError, setAttendanceLoadError] = useState(null);
  const [myName, setMyName] = useState("");
  const [myReg, setMyReg] = useState("");
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const registrationInProgress = useRef(false);
  const selectedTeacherClass = className.trim().toLowerCase();
  const visibleTeacherAttendance =
    teacherAttendance.className === selectedTeacherClass
      ? teacherAttendance.records
      : [];
  const teacherAttendanceError =
    attendanceLoadError?.className === selectedTeacherClass
      ? attendanceLoadError.message
      : "";
  const loadingTeacherAttendance =
    teacherAttendance.className !== selectedTeacherClass &&
    !teacherAttendanceError;

  useEffect(() => {
    const loadData = async () => {
      const s = await AsyncStorage.getItem("students");
      const parsedStudents = s ? JSON.parse(s) : [];
      const savedStudents = Array.isArray(parsedStudents) ? parsedStudents : [];
      const a = await AsyncStorage.getItem(
        "attendance_" + new Date().toDateString(),
      );
      setStudents(savedStudents);
      if (a) setAttendance(JSON.parse(a));

      const savedRegNo = await AsyncStorage.getItem("studentRegNo");
      if (savedRegNo) {
        setMyReg(savedRegNo);
      } else if (savedStudents.length === 1 && savedStudents[0].regNo) {
        setMyReg(savedStudents[0].regNo);
        await AsyncStorage.setItem("studentRegNo", savedStudents[0].regNo);
      }
    };

    void loadData();
    const splashTimer = setTimeout(() => {
      setScreen("home");
    }, 3000);

    return () => clearTimeout(splashTimer);
  }, []);

  // TEACHER: Generate a new class QR every 30 seconds
  useEffect(() => {
    if (screen !== "teacher") return;

    const makeQR = () => {
      const payload = {
        type: "CLASS_ATTENDANCE",
        className: className.trim(),
        teacher: teacherName.trim(),
        time: Date.now(),
        sessionId: Math.random().toString(36).substring(2, 12),
      };

      setQrData(JSON.stringify(payload));
      setSecondsLeft(30);
    };

    makeQR();

    const timer = setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          makeQR();
          return 30;
        }

        return s - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [screen, className, teacherName]);

  useEffect(() => {
    if (screen !== "teacher") return;

    let active = true;

    const loadTeacherAttendance = async () => {
      try {
        const response = await fetch(API_URL);
        const records = await response.json();
        if (!response.ok) {
          throw new Error(
            records?.error || `Attendance request failed (${response.status}).`,
          );
        }

        if (!Array.isArray(records)) {
          throw new Error(
            "The attendance server returned an invalid response.",
          );
        }

        const today = new Date();
        const seenRegNumbers = new Set();
        const todaysAttendance = records
          .filter((record) => {
            return (
              isSameLocalDay(record.date, today) &&
              String(record.subject ?? "")
                .trim()
                .toLowerCase() === selectedTeacherClass
            );
          })
          .filter((record) => {
            const regNo = normalizeRegNo(record.reg_number);
            if (!regNo) return true;
            if (seenRegNumbers.has(regNo)) return false;
            seenRegNumbers.add(regNo);
            return true;
          })
          .map((record) => ({
            name: record.student_name,
            regNo: record.reg_number,
            className: record.subject,
            time: record.scanned_at
              ? new Date(record.scanned_at).toLocaleTimeString()
              : "Present",
          }));

        if (active) {
          setTeacherAttendance({
            className: selectedTeacherClass,
            records: todaysAttendance,
          });
          setAttendanceLoadError(null);
        }
      } catch (error) {
        console.error("Could not load teacher attendance:", error);
        if (active) {
          const details =
            error instanceof Error ? error.message : String(error);
          setAttendanceLoadError({
            className: selectedTeacherClass,
            message: `Could not load attendance from ${API_URL}: ${details}`,
          });
        }
      }
    };

    void loadTeacherAttendance();
    const refreshTimer = setInterval(() => {
      void loadTeacherAttendance();
    }, 5000);

    return () => {
      active = false;
      clearInterval(refreshTimer);
    };
  }, [screen, selectedTeacherClass]);

  // STUDENT SCANS
  // STUDENT SCANS
  const handleScan = async ({ data }) => {
    if (scanned) return;

    setScanned(true);

    try {
      // LOCK 1: Validate QR format
      let qr;

      try {
        qr = JSON.parse(data);
      } catch {
        Alert.alert("Invalid QR", "Please scan your teacher's class QR.");
        return;
      }

      if (
        qr.type !== "CLASS_ATTENDANCE" ||
        !qr.className ||
        !Number.isFinite(qr.time) ||
        !qr.sessionId
      ) {
        Alert.alert("Invalid QR", "This is not a valid class attendance QR.");
        return;
      }

      // LOCK 2: Check QR expiration
      const age = Date.now() - qr.time;

      if (age < 0 || age > 30000) {
        Alert.alert("QR Expired", "Ask your teacher to display a new QR code.");
        return;
      }

      // LOCK 3: Check registration number
      const reg = normalizeRegNo(myReg);

      if (!reg) {
        Alert.alert("Missing Reg No", "Enter your registration number first.");
        return;
      }

      const found = students.find(
        (st) => st.regNo && normalizeRegNo(st.regNo) === reg,
      );

      if (!found) {
        Alert.alert("Not Registered", "You are not registered in this class.");
        return;
      }

      // LOCK 4: Prevent duplicate attendance
      const alreadyMarked = attendance.some(
        (a) =>
          a.regNo &&
          normalizeRegNo(a.regNo) === reg &&
          a.className === qr.className,
      );

      if (alreadyMarked) {
        try {
          const response = await fetch(API_URL);
          if (!response.ok) {
            throw new Error(`Attendance request failed (${response.status}).`);
          }

          const serverRecords = await response.json();
          if (!Array.isArray(serverRecords)) {
            throw new Error(
              "The attendance server returned an invalid response.",
            );
          }

          const alreadySynced = serverRecords.some((record) => {
            return (
              record.reg_number &&
              normalizeRegNo(record.reg_number) === reg &&
              String(record.subject ?? "")
                .trim()
                .toLowerCase() === qr.className.trim().toLowerCase() &&
              isSameLocalDay(record.date)
            );
          });

          if (alreadySynced) {
            Alert.alert(
              "Already Marked",
              "Your attendance for this class is already recorded.",
            );
            return;
          }
        } catch (error) {
          console.error("Could not verify attendance sync:", error);
          Alert.alert(
            "Attendance saved on this device",
            "Could not check the server. Connect to the network and try scanning again.",
          );
          return;
        }
      }

      // CREATE ATTENDANCE RECORD
      const today = new Date();

      const newRecord = {
        ...found,
        className: qr.className,
        teacher: qr.teacher,
        sessionId: qr.sessionId,
        time: today.toLocaleTimeString(),
        date: today.toDateString(),
      };

      const newList = alreadyMarked ? attendance : [...attendance, newRecord];

      // SAVE LOCALLY
      await AsyncStorage.setItem(
        "attendance_" + today.toDateString(),
        JSON.stringify(newList),
      );

      setAttendance(newList);

      // SAVE TO MYSQL BACKEND
      let backendSaved = false;
      try {
        const response = await fetch(API_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            student_name: found.name,
            reg_number: found.regNo,
            subject: qr.className,
            date: formatLocalDate(today),
          }),
        });

        const result = await response.json();
        if (!response.ok || result?.success !== true) {
          throw new Error(
            result?.error || `Attendance request failed (${response.status}).`,
          );
        }

        backendSaved = true;
      } catch (err) {
        console.error("Backend attendance save failed:", err);
      }

      if (backendSaved) {
        Alert.alert(
          "Attendance Successful!",
          `${found.name}, your attendance for ${qr.className} has been recorded.`,
        );
      } else {
        Alert.alert(
          "Attendance saved on this device",
          "The teacher's screen may not update until the server connection is restored.",
        );
      }

      setScreen("home");
    } catch (error) {
      console.log("QR scanning error:", error);

      Alert.alert(
        "Scanning Error",
        "Something went wrong while recording attendance.",
      );
    } finally {
      setScanned(false);
    }
  };
  // --- SCREENS ---
  if (screen === "splash") {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: "#2E7D32",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={{ fontSize: 80 }}>📱✅</Text>
        <Text
          style={{
            fontSize: 32,
            fontWeight: "bold",
            color: "white",
            marginTop: 20,
          }}
        >
          QR ATTENDANCE
        </Text>
        <Text style={{ fontSize: 16, color: "white", marginTop: 10 }}>
          Gulu University
        </Text>
        <Text style={{ fontSize: 14, color: "white", marginTop: 30 }}>
          Loading...
        </Text>
      </View>
    );
  }
  if (screen === "home")
    return (
      <View style={styles.container}>
        <Text style={styles.title}>QR Attendance</Text>
        <Text style={styles.sub}>No Forwarding - QR Expires in 30s</Text>
        <TouchableOpacity
          style={styles.btn}
          onPress={() => setScreen("teacher")}
        >
          <Text style={styles.btnText}>
            👩‍🏫 I&apos;m a Teacher - Generate QR
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.btn, { backgroundColor: "#2196F3" }]}
          onPress={() => setScreen("student")}
        >
          <Text style={styles.btnText}>🧑‍🎓 I&apos;m a Student - Scan QR</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.btn, { backgroundColor: "#FF9800" }]}
          onPress={() => setScreen("register")}
        >
          <Text style={styles.btnText}>📝 Register Student</Text>
        </TouchableOpacity>
      </View>
    );

  if (screen === "teacher")
    return (
      <View style={styles.container}>
        <Text style={styles.title}>Teacher - {className}</Text>
        <TextInput
          style={styles.input}
          placeholder="Teacher Name"
          value={teacherName}
          onChangeText={setTeacherName}
        />
        <TextInput
          style={styles.input}
          placeholder="Class Name e.g. ICT 101"
          value={className}
          onChangeText={setClassName}
        />
        <View
          style={{ backgroundColor: "white", padding: 20, borderRadius: 15 }}
        >
          <QRCode value={qrData || "loading"} size={220} />
        </View>
        <Text
          style={{
            marginTop: 15,
            fontSize: 18,
            color: "red",
            fontWeight: "bold",
          }}
        >
          QR changes in: {secondsLeft}s ⏳
        </Text>
        <Text style={{ marginTop: 5 }}>
          Screenshot will NOT work - it expires!
        </Text>
        <Text style={styles.title2}>
          Present Today: {visibleTeacherAttendance.length}
        </Text>
        {loadingTeacherAttendance ? (
          <Text style={styles.attendanceStatus}>Loading attendance...</Text>
        ) : null}
        {teacherAttendanceError ? (
          <Text style={styles.errorText}>{teacherAttendanceError}</Text>
        ) : null}
        <FlatList
          data={visibleTeacherAttendance}
          keyExtractor={(i, idx) => idx.toString()}
          renderItem={({ item }) => (
            <Text style={styles.item}>
              ✅ {item.name} - {item.time}
            </Text>
          )}
        />
        <TouchableOpacity style={styles.back} onPress={() => setScreen("home")}>
          <Text style={styles.btnText}>Back</Text>
        </TouchableOpacity>
      </View>
    );

  if (screen === "student") {
    if (!permission?.granted)
      return (
        <View style={styles.container}>
          <Text style={styles.title}>Need Camera Permission</Text>
          <TouchableOpacity style={styles.btn} onPress={requestPermission}>
            <Text style={styles.btnText}>Allow Camera</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.back}
            onPress={() => setScreen("home")}
          >
            <Text style={styles.btnText}>Back</Text>
          </TouchableOpacity>
        </View>
      );
    return (
      <View style={styles.container}>
        <Text style={styles.title}>Scan Teacher QR</Text>
        <TextInput
          style={styles.input}
          placeholder="Your Reg No e.g. GU/2024/001"
          value={myReg}
          autoCapitalize="characters"
          autoCorrect={false}
          onChangeText={setMyReg}
        />
        <Text style={{ marginBottom: 10 }}>
          {myReg.trim()
            ? `Scanning as ${myReg.trim()}`
            : "Enter your Reg No first, then scan"}
        </Text>
        <View
          style={{
            width: 300,
            height: 300,
            overflow: "hidden",
            borderRadius: 15,
          }}
        >
          {myReg.trim() ? (
            <CameraView
              style={{ flex: 1 }}
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onBarcodeScanned={handleScan}
            />
          ) : (
            <View style={styles.scanPrompt}>
              <Text style={styles.scanPromptText}>
                Enter a registered number to enable scanning.
              </Text>
            </View>
          )}
        </View>
        <TouchableOpacity style={styles.back} onPress={() => setScreen("home")}>
          <Text style={styles.btnText}>Cancel Scan</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // Register screen - same as before, simplified
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Register Student</Text>
      <TextInput
        style={styles.input}
        placeholder="Full Name"
        value={myName}
        onChangeText={setMyName}
      />
      <TextInput
        style={styles.input}
        placeholder="Reg No"
        value={myReg}
        onChangeText={setMyReg}
      />
      <TouchableOpacity
        style={styles.btn}
        onPress={async () => {
          if (registrationInProgress.current) return;
          registrationInProgress.current = true;

          try {
            const name = myName.trim();
            const regNo = myReg.trim();

            if (!name || !regNo) {
              Alert.alert(
                "Missing details",
                "Enter your name and registration number.",
              );
              return;
            }

            const storedStudents = await AsyncStorage.getItem("students");
            const currentStudents = storedStudents
              ? JSON.parse(storedStudents)
              : students;
            const studentList = Array.isArray(currentStudents)
              ? currentStudents
              : students;

            if (
              studentList.some(
                (student) =>
                  student.regNo &&
                  normalizeRegNo(student.regNo) === normalizeRegNo(regNo),
              )
            ) {
              Alert.alert(
                "Already registered",
                "This registration number is already in use. Enter your registered number on the scan screen.",
              );
              return;
            }

            const newStudents = [...studentList, { name, regNo }];
            await AsyncStorage.multiSet([
              ["students", JSON.stringify(newStudents)],
              ["studentRegNo", regNo],
            ]);

            setStudents(newStudents);
            setMyReg(regNo);
            setMyName("");
            Alert.alert(
              "Registration saved",
              "You can now scan your teacher's QR code.",
            );
            setScreen("home");
          } catch (error) {
            console.error("Student registration failed:", error);
            Alert.alert(
              "Registration failed",
              "Could not save your registration. Please try again.",
            );
          } finally {
            registrationInProgress.current = false;
          }
        }}
      >
        <Text style={styles.btnText}>Save Student</Text>
      </TouchableOpacity>
      <TouchableOpacity style={styles.back} onPress={() => setScreen("home")}>
        <Text style={styles.btnText}>Back</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 20,
    justifyContent: "center",
    backgroundColor: "#f5f5f5",
  },
  title: {
    fontSize: 26,
    fontWeight: "bold",
    textAlign: "center",
    marginBottom: 10,
  },
  title2: { fontSize: 20, fontWeight: "bold", marginTop: 20 },
  sub: { textAlign: "center", marginBottom: 20, color: "#666" },
  input: {
    backgroundColor: "white",
    padding: 15,
    borderRadius: 10,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: "#ddd",
  },
  scanPrompt: {
    flex: 1,
    backgroundColor: "#e9e9e9",
    justifyContent: "center",
    padding: 20,
  },
  scanPromptText: {
    color: "#666",
    textAlign: "center",
  },
  btn: {
    backgroundColor: "#4CAF50",
    padding: 18,
    borderRadius: 12,
    marginBottom: 12,
  },
  back: {
    backgroundColor: "#333",
    padding: 15,
    borderRadius: 12,
    marginTop: 10,
  },
  btnText: {
    color: "white",
    textAlign: "center",
    fontWeight: "bold",
    fontSize: 16,
  },
  item: {
    backgroundColor: "white",
    padding: 12,
    marginTop: 5,
    borderRadius: 8,
  },
  errorText: {
    color: "#b00020",
    marginTop: 8,
  },
  attendanceStatus: {
    color: "#666",
    marginTop: 8,
  },
});
