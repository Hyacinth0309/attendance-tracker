import { useState, useRef, useEffect } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { Scanner } from '@yudiel/react-qr-scanner';
import Database from '@tauri-apps/plugin-sql';
import toast, { Toaster } from 'react-hot-toast';
import { initDB } from './db';
import './App.css';

const getTodayDateString = () => new Date().toLocaleDateString();

const formatTimeDisplay = (time24: string) => {
  if (!time24) return '';
  const [h, m] = time24.split(':').map(Number);
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${m.toString().padStart(2, '0')} ${period}`;
};

function App() {
  const [activeTab, setActiveTab] = useState<'add' | 'records' | 'scanner'>('add');

  const [studentId, setStudentId] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [suffix, setSuffix] = useState('');
  const [section, setSection] = useState('');

  const [dbInstance, setDbInstance] = useState<Database | null>(null);
  const [lastScanned, setLastScanned] = useState<string>('');

  // Theme: 'light' or 'dark', persisted in localStorage
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return (localStorage.getItem('theme') as 'light' | 'dark') || 'light';
    } catch (e) {
      return 'light';
    }
  });

  const [studentsList, setStudentsList] = useState<any[]>([]);
  const [selectedStudent, setSelectedStudent] = useState<any>(null);
  const [viewingSection, setViewingSection] = useState<string | null>(null);

  const [editingStudent, setEditingStudent] = useState<any>(null);
  const [editForm, setEditForm] = useState({ id: 0, student_id: '', first_name: '', last_name: '', suffix: '', section: '' });

  const [editingSectionName, setEditingSectionName] = useState<{old: string, new: string, cutoff_time: string} | null>(null);

  // BAGO: master list ng sections (name + cutoff_time), hiwalay na sa students
  const [sectionsList, setSectionsList] = useState<any[]>([]);
  const [showAddSectionModal, setShowAddSectionModal] = useState(false);
  const [newSectionForm, setNewSectionForm] = useState({ name: '', cutoff_time: '' });

  // BAGO: tracker kung sino na present/late ngayong araw (student_id -> {time, status})
  const [todayAttendance, setTodayAttendance] = useState<Record<string, {time: string, status: string}>>({});

  const modalQrRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const setupDB = async () => {
      try {
        const db = await initDB();
        setDbInstance(db);
      } catch (error) {
        toast.error("Failed to initialize the database.");
        console.error(error);
      }
    };
    setupDB();
  }, []);

  // Apply theme class to document root and persist preference
  useEffect(() => {
    try {
      const root = document.documentElement;
      if (theme === 'dark') root.classList.add('dark');
      else root.classList.remove('dark');
      localStorage.setItem('theme', theme);
    } catch (e) {
      // ignore (SSR or restricted env)
    }
  }, [theme]);

  const fetchSections = async () => {
    if (!dbInstance) return;
    try {
      const result = await dbInstance.select('SELECT * FROM sections ORDER BY name ASC');
      setSectionsList(result as any[]);
    } catch (error) {
      console.error("Failed to load sections:", error);
    }
  };

  useEffect(() => {
    fetchSections();
  }, [dbInstance]);

  useEffect(() => {
    const fetchStudents = async () => {
      if (!dbInstance || activeTab !== 'records') return;
      try {
        const result = await dbInstance.select('SELECT * FROM students ORDER BY id DESC');
        setStudentsList(result as any[]);

        const todayStr = getTodayDateString();
        const logs: any[] = await dbInstance.select(
          'SELECT student_id, time_in, status FROM attendance_logs WHERE date = $1',
          [todayStr]
        );
        const attendanceMap: Record<string, {time: string, status: string}> = {};
        logs.forEach((log) => { attendanceMap[log.student_id] = { time: log.time_in, status: log.status || 'Present' }; });
        setTodayAttendance(attendanceMap);
      } catch (error) {
        toast.error("Failed to load students.");
        console.error(error);
      }
    };
    fetchStudents();
  }, [activeTab, dbInstance]);

  const handleSave = async () => {
    if (!studentId || !firstName || !lastName || !section) {
      toast.error("Please fill in all details, including the Section!");
      return;
    }
    if (!dbInstance) return;

    try {
      await dbInstance.execute(
        'INSERT INTO students (student_id, first_name, last_name, suffix, section) VALUES ($1, $2, $3, $4, $5)',
        [studentId, firstName, lastName, suffix, section]
      );

      toast.success(`${firstName} ${lastName} added to ${section}!`);

      // BAGO: hindi na lilipat sa Records. I-clear lang yung pangalan/ID,
      // pero panatilihin ang Section para tuloy-tuloy ang pag-add sa parehong klase.
      setStudentId('');
      setFirstName('');
      setLastName('');
      setSuffix('');

    } catch (error) {
      toast.error("Save failed! This Student ID might already exist.");
    }
  };

  const handleDeleteStudent = async (id: number, studentId: string, name: string) => {
    if (!window.confirm(`Are you sure you want to delete the record for ${name}? This will also remove any attendance logs for this student.`)) return;
    if (!dbInstance) return;

    try {
      // Remove attendance logs for this student first to avoid FK conflicts
      await dbInstance.execute('DELETE FROM attendance_logs WHERE student_id = $1', [studentId]);
      await dbInstance.execute('DELETE FROM students WHERE id = $1', [id]);
      setStudentsList(prev => prev.filter(s => s.id !== id));
      toast.success("Student and related attendance logs deleted.");
    } catch (error) {
      toast.error("Failed to delete the student.");
      console.error(error);
    }
  };

  const handleDeleteSection = async (sectionName: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!window.confirm(`⚠️ WARNING: Delete the entire section '${sectionName}'?\nAll students inside this section will be permanently removed!`)) return;
    if (!dbInstance) return;

    try {
      // Delete attendance logs for students in this section first to avoid FK issues
      await dbInstance.execute(
        'DELETE FROM attendance_logs WHERE student_id IN (SELECT student_id FROM students WHERE section = $1)',
        [sectionName]
      );
      await dbInstance.execute('DELETE FROM students WHERE section = $1', [sectionName]);
      await dbInstance.execute('DELETE FROM sections WHERE name = $1', [sectionName]);
      setStudentsList(prev => prev.filter(s => s.section !== sectionName));
      await fetchSections();
      toast.success(`Section ${sectionName} has been deleted.`);
    } catch (error) {
      toast.error("Failed to delete the section.");
      console.error(error);
    }
  };

  const handleUpdateSection = async () => {
    if (!editingSectionName?.new) {
      toast.error("Section name cannot be empty!");
      return;
    }
    if (!dbInstance) return;

    try {
      await dbInstance.execute(
        'UPDATE sections SET name = $1, cutoff_time = $2 WHERE name = $3',
        [editingSectionName.new, editingSectionName.cutoff_time || null, editingSectionName.old]
      );
      await dbInstance.execute(
        'UPDATE students SET section = $1 WHERE section = $2',
        [editingSectionName.new, editingSectionName.old]
      );

      setStudentsList(prev => prev.map(s => s.section === editingSectionName.old ? { ...s, section: editingSectionName.new } : s));
      await fetchSections();
      setEditingSectionName(null);
      toast.success("Section updated successfully!");
    } catch (error) {
      toast.error("Failed to update the section.");
      console.error(error);
    }
  };

  const handleAddSection = async () => {
    if (!newSectionForm.name.trim()) {
      toast.error("Section name cannot be empty!");
      return;
    }
    if (!dbInstance) return;

    try {
      await dbInstance.execute(
        'INSERT INTO sections (name, cutoff_time) VALUES ($1, $2)',
        [newSectionForm.name.trim(), newSectionForm.cutoff_time || null]
      );
      await fetchSections();
      setSection(newSectionForm.name.trim());
      setShowAddSectionModal(false);
      setNewSectionForm({ name: '', cutoff_time: '' });
      toast.success("Section added!");
    } catch (error) {
      toast.error("Failed to add section. It might already exist.");
      console.error(error);
    }
  };

  const openEditModal = (student: any) => {
    setEditForm({ ...student, suffix: student.suffix || '' });
    setEditingStudent(student);
  };

  const handleUpdate = async () => {
    if (!editForm.student_id || !editForm.first_name || !editForm.last_name || !editForm.section) {
      toast.error("Fields cannot be empty!");
      return;
    }
    if (!dbInstance) return;

    try {
      await dbInstance.execute(
        'UPDATE students SET student_id = $1, first_name = $2, last_name = $3, suffix = $4, section = $5 WHERE id = $6',
        [editForm.student_id, editForm.first_name, editForm.last_name, editForm.suffix, editForm.section, editForm.id]
      );

      setStudentsList(prev => prev.map(s => s.id === editForm.id ? editForm : s));
      setEditingStudent(null);
      toast.success("Record updated successfully!");
    } catch (error) {
      toast.error("Update failed! The Student ID might be in use.");
      console.error(error);
    }
  };

  const handleScan = async (scannedId: string) => {
    if (!dbInstance || scannedId === lastScanned) return;
    setLastScanned(scannedId);

    try {
      const students: any[] = await dbInstance.select(
        'SELECT * FROM students WHERE student_id = $1',
        [scannedId]
      );

      if (students.length === 0) {
        toast.error(`Unrecognized ID: ${scannedId}`);
        setTimeout(() => setLastScanned(''), 3000);
        return;
      }

      const student = students[0];
      const dateToday = getTodayDateString();

      const existingLogs: any[] = await dbInstance.select(
        'SELECT * FROM attendance_logs WHERE student_id = $1 AND date = $2',
        [scannedId, dateToday]
      );

      if (existingLogs.length > 0) {
        toast(`${student.first_name} ${student.last_name} is already marked ${existingLogs[0].status || 'Present'} today (${existingLogs[0].time_in})`, {
          icon: 'ℹ️',
          duration: 3500,
        });
        setTimeout(() => setLastScanned(''), 3000);
        return;
      }

      const now = new Date();
      const timeIn = now.toLocaleTimeString();

      // BAGO: i-determine kung "Late" base sa cutoff_time ng section ng student
      const sectionInfo = sectionsList.find(sec => sec.name === student.section);
      let status = 'Present';
      if (sectionInfo?.cutoff_time) {
        const [cutoffH, cutoffM] = sectionInfo.cutoff_time.split(':').map(Number);
        const cutoffDate = new Date();
        cutoffDate.setHours(cutoffH, cutoffM, 0, 0);
        if (now > cutoffDate) {
          status = 'Late';
        }
      }

      await dbInstance.execute(
        'INSERT INTO attendance_logs (student_id, time_in, date, status) VALUES ($1, $2, $3, $4)',
        [scannedId, timeIn, dateToday, status]
      );

      if (status === 'Late') {
        toast(`LATE: ${student.first_name} ${student.last_name}\n${timeIn}`, {
          duration: 4000,
          icon: '⚠️',
          style: { border: '1px solid #ed8936', padding: '16px', color: '#9c4221' },
        });
      } else {
        toast.success(`PRESENT: ${student.first_name} ${student.last_name}\n${timeIn}`, {
          duration: 4000,
          style: { border: '1px solid #48bb78', padding: '16px', color: '#2f855a' },
          iconTheme: { primary: '#48bb78', secondary: '#FFFAEE' },
        });
      }

      setTodayAttendance(prev => ({ ...prev, [scannedId]: { time: timeIn, status } }));

      setTimeout(() => setLastScanned(''), 3000);

    } catch (error) {
      console.error("Scan processing error:", error);
    }
  };

  const downloadModalQR = () => {
    const canvas = modalQrRef.current?.querySelector('canvas');
    if (canvas && selectedStudent) {
      const pngUrl = canvas.toDataURL('image/png');
      const downloadLink = document.createElement('a');
      downloadLink.href = pngUrl;
      downloadLink.download = `${selectedStudent.section}-${selectedStudent.last_name}-QR.png`;
      document.body.appendChild(downloadLink);
      downloadLink.click();
      document.body.removeChild(downloadLink);
      toast.success('QR Code downloaded successfully! View in your downloads folder.');
    }
  };

  return (
    <div className="dashboard">
      <Toaster position="top-right" />

      <div className="sidebar">
        <div className="sidebar-header">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', width: '100%' }}>
            <div>
              <h2>Attendance</h2>
              <p>Tracker System</p>
            </div>
            <button className="theme-toggle" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label="Toggle theme">
              {theme === 'dark' ? '🌙' : '☀️'}
            </button>
          </div>
        </div>
        <ul className="sidebar-menu">
          <li className={activeTab === 'add' ? 'active' : ''} onClick={() => { setActiveTab('add'); setViewingSection(null); }}>
            Add Student
          </li>
          <li className={activeTab === 'records' ? 'active' : ''} onClick={() => { setActiveTab('records'); setViewingSection(null); }}>
            View Records
          </li>
          <li className={activeTab === 'scanner' ? 'active' : ''} onClick={() => { setActiveTab('scanner'); setViewingSection(null); }}>
            QR Scanner
          </li>
        </ul>
      </div>

      <div className="main-content">

        {activeTab === 'add' && (
          <>
            <div className="top-header">
              <h1>Student Registration</h1>
            </div>
            <div className="content-layout" style={{ justifyContent: 'center' }}>
              <div className="card form-card" style={{ maxWidth: '600px' }}>
                <h3>Student Details</h3>

                <div className="form-row">
                  <div className="form-group">
                    <label>Student ID</label>
                    <input type="text" placeholder="Ex. 2026-001" value={studentId} onChange={(e) => setStudentId(e.target.value)} />
                  </div>
                  <div className="form-group">
                    <label>Section</label>
                    <select
                      value={section}
                      onChange={(e) => {
                        if (e.target.value === '__add_new__') {
                          setShowAddSectionModal(true);
                        } else {
                          setSection(e.target.value);
                        }
                      }}
                    >
                      <option value="">-- Select Section --</option>
                      {sectionsList.map((sec) => (
                        <option key={sec.id} value={sec.name}>{sec.name}</option>
                      ))}
                      <option value="__add_new__">+ Add New Section</option>
                    </select>
                  </div>
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label>First Name</label>
                    <input type="text" placeholder="John" value={firstName} onChange={(e) => setFirstName(e.target.value)} />
                  </div>
                  <div className="form-group">
                    <label>Last Name</label>
                    <input type="text" placeholder="Doe" value={lastName} onChange={(e) => setLastName(e.target.value)} />
                  </div>
                </div>
                <div className="form-group">
                  <label>Suffix (Optional)</label>
                  <input type="text" placeholder="e.g. Jr., Sr., III" value={suffix} onChange={(e) => setSuffix(e.target.value)} />
                </div>
                <button className="btn-save" onClick={handleSave}>Save Student</button>
              </div>
            </div>
          </>
        )}

        {activeTab === 'records' && (
          <>
            <div className="top-header">
              <h1>Attendance & Student Records</h1>
            </div>
            <div style={{ padding: '32px' }}>
              <div className="card" style={{ width: '100%' }}>

                {!viewingSection ? (
                  <>
                    <h3>Sections / Classes</h3>
                    {sectionsList.length === 0 ? (
                      <p style={{ color: '#718096', marginTop: '16px' }}>No sections added yet. Pumunta sa "+ Add Student" para gumawa ng section.</p>
                    ) : (
                      <div className="sections-grid">
                        {sectionsList.map((sec) => (
                          <div key={sec.id} className="section-card" onClick={() => setViewingSection(sec.name)}>
                            <h2>{sec.name}</h2>
                            <p>{studentsList.filter(s => s.section === sec.name).length} Students</p>
                            {sec.cutoff_time && (
                              <p style={{ fontSize: '12px', color: '#a0aec0' }}>Cutoff: {formatTimeDisplay(sec.cutoff_time)}</p>
                            )}

                            <button
                              className="btn-edit-section"
                              onClick={(e) => { e.stopPropagation(); setEditingSectionName({ old: sec.name, new: sec.name, cutoff_time: sec.cutoff_time || '' }); }}
                            >
                              Edit Section
                            </button>

                            <button className="btn-delete-section" onClick={(e) => handleDeleteSection(sec.name, e)}>
                              Delete Section
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <button className="btn-back" onClick={() => setViewingSection(null)}>
                      ← Back to Sections
                    </button>
                    <h3>Students in Section: <span style={{ color: '#3182ce' }}>{viewingSection}</span></h3>

                    <table className="records-table">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Student ID</th>
                          <th>Last Name</th>
                          <th>First Name</th>
                          <th>Suffix</th>
                          <th>Status</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {studentsList.filter(s => s.section === viewingSection).map((student, index) => {
                          const presentInfo = todayAttendance[student.student_id];
                          return (
                            <tr key={student.id}>
                              <td>{index + 1}</td>
                              <td style={{ fontFamily: 'monospace', fontWeight: 'bold' }}>{student.student_id}</td>
                              <td>{student.last_name}</td>
                              <td>{student.first_name}</td>
                              <td>{student.suffix ? student.suffix : '-'}</td>
                              <td>
                                {!presentInfo ? (
                                  <span style={{ color: '#a0aec0' }}>Not yet</span>
                                ) : presentInfo.status === 'Late' ? (
                                  <span style={{ color: '#c05621', fontWeight: 'bold' }}>⚠️ Late ({presentInfo.time})</span>
                                ) : (
                                  <span style={{ color: '#2f855a', fontWeight: 'bold' }}>✅ Present ({presentInfo.time})</span>
                                )}
                              </td>
                              <td>
                                <button className="btn-view" onClick={() => setSelectedStudent(student)}>
                                  View QR
                                </button>
                                <button className="btn-edit" onClick={() => openEditModal(student)}>
                                  Edit
                                </button>
                                <button className="btn-delete" onClick={() => handleDeleteStudent(student.id, student.student_id, student.last_name)}>
                                  Delete
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                        {studentsList.filter(s => s.section === viewingSection).length === 0 && (
                          <tr><td colSpan={7} style={{textAlign: 'center'}}>No students found in this section.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </>
                )}

              </div>
            </div>
          </>
        )}

        {activeTab === 'scanner' && (
          <>
            <div className="top-header">
              <h1>QR Attendance Scanner</h1>
            </div>
            <div style={{ padding: '32px', display: 'flex', justifyContent: 'center' }}>
              <div className="card" style={{ width: '100%', maxWidth: '500px', textAlign: 'center' }}>
                <h3 style={{ marginBottom: '16px' }}>Align QR Code to Camera</h3>
                <div style={{ borderRadius: '12px', overflow: 'hidden', border: '2px solid #e2e8f0' }}>
                  <Scanner
                    onScan={(result) => {
                      if (result && result.length > 0) handleScan(result[0].rawValue);
                    }}
                    onError={(error) => console.log(error?.message)}
                  />
                </div>
              </div>
            </div>
          </>
        )}

      </div>

      {/* QR MODAL */}
      {selectedStudent && (
        <div className="modal-overlay" onClick={() => setSelectedStudent(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginBottom: '16px', color: '#2d3748' }}>Student QR Code</h3>
            <div className="qr-container" ref={modalQrRef}>
              <QRCodeCanvas value={selectedStudent.student_id} size={200} level={"H"} includeMargin={true}/>
            </div>
            <h4 className="student-name" style={{ marginTop: '12px' }}>
              {selectedStudent.last_name}, {selectedStudent.first_name}{selectedStudent.suffix ? ` ${selectedStudent.suffix}` : ''}
            </h4>
            <p className="student-id-display">{selectedStudent.student_id} • {selectedStudent.section}</p>
            <button className="btn-download" onClick={downloadModalQR}>Download PNG</button>
            <button className="btn-close" onClick={() => setSelectedStudent(null)}>Close</button>
          </div>
        </div>
      )}

      {/* EDIT STUDENT MODAL */}
      {editingStudent && (
        <div className="modal-overlay" onClick={() => setEditingStudent(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ width: '400px' }}>
            <h3 style={{ marginBottom: '20px', color: '#2d3748', textAlign: 'left', borderBottom: '1px solid #e2e8f0', paddingBottom: '10px' }}>
              Edit Student
            </h3>

            <div className="form-group" style={{ textAlign: 'left' }}>
              <label>Student ID</label>
              <input type="text" value={editForm.student_id} onChange={(e) => setEditForm({...editForm, student_id: e.target.value})} />
            </div>

            <div className="form-group" style={{ textAlign: 'left' }}>
              <label>Section</label>
              <select value={editForm.section} onChange={(e) => setEditForm({...editForm, section: e.target.value})}>
                <option value="">-- Select Section --</option>
                {sectionsList.map((sec) => (
                  <option key={sec.id} value={sec.name}>{sec.name}</option>
                ))}
              </select>
            </div>

            <div className="form-row" style={{ textAlign: 'left' }}>
              <div className="form-group">
                <label>First Name</label>
                <input type="text" value={editForm.first_name} onChange={(e) => setEditForm({...editForm, first_name: e.target.value})} />
              </div>
              <div className="form-group">
                <label>Last Name</label>
                <input type="text" value={editForm.last_name} onChange={(e) => setEditForm({...editForm, last_name: e.target.value})} />
              </div>
            </div>

            <div className="form-group" style={{ textAlign: 'left' }}>
              <label>Suffix</label>
              <input type="text" placeholder="e.g. Jr., Sr., III" value={editForm.suffix} onChange={(e) => setEditForm({...editForm, suffix: e.target.value})} />
            </div>

            <div style={{ display: 'flex', gap: '10px', marginTop: '20px' }}>
              <button className="btn-save" onClick={handleUpdate} style={{ marginTop: '0' }}>Update Record</button>
              <button className="btn-close" onClick={() => setEditingStudent(null)} style={{ marginTop: '0' }}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* EDIT SECTION MODAL (Name + Cutoff Time) */}
      {editingSectionName && (
        <div className="modal-overlay" onClick={() => setEditingSectionName(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ width: '350px' }}>
            <h3 style={{ marginBottom: '20px', color: '#2d3748', textAlign: 'left', borderBottom: '1px solid #e2e8f0', paddingBottom: '10px' }}>
              Edit Section
            </h3>

            <div className="form-group" style={{ textAlign: 'left' }}>
              <label>Section Name</label>
              <input
                type="text"
                value={editingSectionName.new}
                onChange={(e) => setEditingSectionName({...editingSectionName, new: e.target.value})}
              />
            </div>

            <div className="form-group" style={{ textAlign: 'left' }}>
              <label>Time-in Cutoff (optional)</label>
              <input
                type="time"
                value={editingSectionName.cutoff_time}
                onChange={(e) => setEditingSectionName({...editingSectionName, cutoff_time: e.target.value})}
              />
              <p style={{ fontSize: '12px', color: '#718096', marginTop: '4px' }}>Lagpas dito = mamarkahan na "Late".</p>
            </div>

            <div style={{ display: 'flex', gap: '10px', marginTop: '20px' }}>
              <button className="btn-save" onClick={handleUpdateSection} style={{ marginTop: '0' }}>Save</button>
              <button className="btn-close" onClick={() => setEditingSectionName(null)} style={{ marginTop: '0' }}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* ADD NEW SECTION MODAL */}
      {showAddSectionModal && (
        <div className="modal-overlay" onClick={() => setShowAddSectionModal(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ width: '350px' }}>
            <h3 style={{ marginBottom: '20px', color: '#2d3748', textAlign: 'left', borderBottom: '1px solid #e2e8f0', paddingBottom: '10px' }}>
              Add New Section
            </h3>

            <div className="form-group" style={{ textAlign: 'left' }}>
              <label>Section Name</label>
              <input
                type="text"
                placeholder="e.g. BSIT-4A"
                value={newSectionForm.name}
                onChange={(e) => setNewSectionForm({...newSectionForm, name: e.target.value})}
              />
            </div>

            <div className="form-group" style={{ textAlign: 'left' }}>
              <label>Time-in Cutoff (optional)</label>
              <input
                type="time"
                value={newSectionForm.cutoff_time}
                onChange={(e) => setNewSectionForm({...newSectionForm, cutoff_time: e.target.value})}
              />
              <p style={{ fontSize: '12px', color: '#718096', marginTop: '4px' }}>Iwan blangko kung walang cutoff na gusto.</p>
            </div>

            <div style={{ display: 'flex', gap: '10px', marginTop: '20px' }}>
              <button className="btn-save" onClick={handleAddSection} style={{ marginTop: '0' }}>Add Section</button>
              <button className="btn-close" onClick={() => setShowAddSectionModal(false)} style={{ marginTop: '0' }}>Cancel</button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

export default App;