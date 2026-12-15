class OfflineAttendanceDraft {
  const OfflineAttendanceDraft({
    required this.academicSessionId,
    required this.sectionId,
    required this.studentId,
    required this.studentName,
    required this.attendanceDate,
    required this.status,
    required this.expectedSyncVersion,
    required this.clientUpdatedAt,
    required this.sourceDeviceId,
  });

  final String academicSessionId;
  final String sectionId;
  final String studentId;
  final String studentName;
  final String attendanceDate;
  final String status;
  final int expectedSyncVersion;
  final DateTime clientUpdatedAt;
  final String sourceDeviceId;

  Map<String, dynamic> toSyncJson() {
    return {
      'academic_session_id': academicSessionId,
      'section_id': sectionId,
      'student_id': studentId,
      'attendance_date': attendanceDate,
      'status': status,
      'expected_sync_version': expectedSyncVersion,
      'client_updated_at': clientUpdatedAt.toUtc().toIso8601String(),
      'source_device_id': sourceDeviceId,
    };
  }
}

class OfflineAttendanceOutbox {
  final List<OfflineAttendanceDraft> _queue = [];

  List<OfflineAttendanceDraft> get pending => List.unmodifiable(_queue);

  void enqueue(OfflineAttendanceDraft draft) {
    _queue.removeWhere(
      (item) =>
          item.studentId == draft.studentId &&
          item.attendanceDate == draft.attendanceDate &&
          item.sectionId == draft.sectionId,
    );
    _queue.add(draft);
  }

  void clearSyncedStudent(String studentId, String attendanceDate) {
    _queue.removeWhere(
      (item) => item.studentId == studentId && item.attendanceDate == attendanceDate,
    );
  }
}
