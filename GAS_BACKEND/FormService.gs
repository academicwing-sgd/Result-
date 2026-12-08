/**
 * Dynamic Form Builder, Conditional Validation, Repeatable Sections,
 * Versioning, Drive Upload & Analytics Service for GAS_BACKEND.
 */
const FormService = {
  VALID_TYPES_: [
    'SHORT_TEXT', 'LONG_TEXT', 'NUMBER', 'DATE', 'TIME', 'DATETIME',
    'DROPDOWN', 'SINGLE_CHOICE', 'MULTIPLE_CHOICE', 'CHECKBOX', 'YES_NO',
    'EMAIL', 'MOBILE', 'FILE_UPLOAD', 'IMAGE_UPLOAD',
    'COLLEGE_SELECT', 'TEACHER_SELECT', 'SUBJECT_SELECT', 'CLASS_SELECT',
    'INSTRUCTIONS', 'SECTION_HEADING'
  ],
  CHOICE_TYPES_: ['DROPDOWN', 'SINGLE_CHOICE', 'MULTIPLE_CHOICE', 'CHECKBOX'],
  NON_INPUT_TYPES_: ['INSTRUCTIONS', 'SECTION_HEADING'],
  ALLOWED_EXT_: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'png', 'jpg', 'jpeg', 'webp', 'gif'],
  ALLOWED_IMG_MIMES_: ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'],

  safeJson_: function (raw, fallback) {
    if (raw === null || raw === undefined || raw === '') return fallback;
    if (typeof raw !== 'string') return raw;
    try {
      return JSON.parse(raw);
    } catch (_e) {
      return fallback;
    }
  },

  sanitizeKey_: function (raw, idx) {
    const cleaned = String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64);
    return cleaned || ('field_' + (idx + 1));
  },

  sanitizeFileName_: function (raw) {
    return String(raw || 'upload.bin')
      .replace(/[/\\?%*:|"<>]/g, '_')
      .replace(/\s+/g, '_')
      .slice(0, 140);
  },

  isPresent_: function (val) {
    if (val === null || val === undefined) return false;
    if (typeof val === 'boolean') return true;
    if (typeof val === 'number') return isFinite(val);
    if (typeof val === 'string') return val.trim().length > 0;
    if (Array.isArray(val)) return val.length > 0;
    if (typeof val === 'object') return Boolean(val.file_id || val.drive_file_id || Object.keys(val).length > 0);
    return false;
  },

  toText_: function (val) {
    if (val === null || val === undefined) return '';
    if (typeof val === 'boolean') return val ? 'Yes' : 'No';
    if (typeof val === 'number') return String(val);
    if (typeof val === 'string') return val.trim();
    if (Array.isArray(val)) {
      return val.map(function (x) { return FormService.toText_(x); }).filter(Boolean).join(', ');
    }
    if (typeof val === 'object') {
      if (val.file_name) return String(val.file_name);
      if (val.label) return String(val.label);
      return JSON.stringify(val);
    }
    return String(val);
  },

  evalConditions_: function (rules, matchMode, valuesByKey) {
    if (!rules || rules.length === 0) return true;
    const mode = matchMode === 'ANY' ? 'ANY' : 'ALL';
    const check = function (rule) {
      const actual = valuesByKey[rule.source_field_key];
      const expected = String(rule.value !== undefined && rule.value !== null ? rule.value : '').trim().toLowerCase();
      const actualStr = FormService.toText_(actual).toLowerCase();
      const actualArr = Array.isArray(actual) ? actual.map(function (v) { return String(v).trim().toLowerCase(); }) : null;

      switch (rule.operator) {
        case 'not_empty': return FormService.isPresent_(actual);
        case 'empty': return !FormService.isPresent_(actual);
        case 'equals': return actualArr ? actualArr.indexOf(expected) !== -1 : actualStr === expected;
        case 'not_equals': return actualArr ? actualArr.indexOf(expected) === -1 : actualStr !== expected;
        case 'contains':
          return actualArr
            ? actualArr.some(function (x) { return x.indexOf(expected) !== -1; })
            : actualStr.indexOf(expected) !== -1;
        case 'gt': return isFinite(Number(actual)) && isFinite(Number(rule.value)) && Number(actual) > Number(rule.value);
        case 'lt': return isFinite(Number(actual)) && isFinite(Number(rule.value)) && Number(actual) < Number(rule.value);
        default: return true;
      }
    };
    return mode === 'ANY' ? rules.some(check) : rules.every(check);
  },

  isFieldVisible_: function (field, valuesByKey) {
    const rules = (field.conditional && field.conditional.visibility_rules) || [];
    if (rules.length === 0) return true;
    return this.evalConditions_(rules, field.conditional.visibility_match, valuesByKey);
  },

  isFieldRequired_: function (field, valuesByKey) {
    if (this.NON_INPUT_TYPES_.indexOf(field.field_type) !== -1) return false;
    if (!this.isFieldVisible_(field, valuesByKey)) return false;
    if (field.is_required) return true;
    const reqRules = (field.conditional && field.conditional.required_rules) || [];
    if (reqRules.length === 0) return false;
    return this.evalConditions_(reqRules, field.conditional.required_match, valuesByKey);
  },

  getSetting_: function (key, fallback) {
    const found = SheetRepository.readAll('Settings').find(function (s) {
      return String(s.setting_key) === String(key);
    });
    return found ? String(found.setting_value) : fallback;
  },

  validateAndNormalizeValue_: function (field, rawValue, required, catalogs, formId) {
    const present = this.isPresent_(rawValue);
    if (required && !present) {
      throw new Error('VALIDATION: "' + field.label + '" is required.');
    }
    if (!present) {
      return { valueText: '', valueJson: null, driveFileId: '', driveFileName: '' };
    }

    const v = field.validation || {};
    const str = typeof rawValue === 'string' ? rawValue.trim() : this.toText_(rawValue);

    switch (field.field_type) {
      case 'SHORT_TEXT':
      case 'LONG_TEXT': {
        if (v.min_length !== undefined && v.min_length !== null && v.min_length !== '' && str.length < Number(v.min_length)) {
          throw new Error('VALIDATION: "' + field.label + '" must be at least ' + v.min_length + ' characters.');
        }
        if (v.max_length !== undefined && v.max_length !== null && v.max_length !== '' && str.length > Number(v.max_length)) {
          throw new Error('VALIDATION: "' + field.label + '" must be at most ' + v.max_length + ' characters.');
        }
        if (v.pattern) {
          let regex = null;
          try {
            regex = new RegExp(v.pattern);
          } catch (_reErr) {
            regex = null;
          }
          if (regex && !regex.test(str)) {
            throw new Error('VALIDATION: ' + (v.pattern_message || ('"' + field.label + '" does not match required format.')));
          }
        }
        return { valueText: str, valueJson: str, driveFileId: '', driveFileName: '' };
      }

      case 'NUMBER': {
        const num = Number(rawValue);
        if (!isFinite(num)) {
          throw new Error('VALIDATION: "' + field.label + '" must be a valid number.');
        }
        if (v.min_value !== undefined && v.min_value !== null && v.min_value !== '' && num < Number(v.min_value)) {
          throw new Error('VALIDATION: "' + field.label + '" cannot be less than ' + v.min_value + '.');
        }
        if (v.max_value !== undefined && v.max_value !== null && v.max_value !== '' && num > Number(v.max_value)) {
          throw new Error('VALIDATION: "' + field.label + '" cannot exceed ' + v.max_value + '.');
        }
        return { valueText: String(num), valueJson: num, driveFileId: '', driveFileName: '' };
      }

      case 'EMAIL': {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i.test(str)) {
          throw new Error('VALIDATION: "' + field.label + '" must be a valid email address.');
        }
        return { valueText: str, valueJson: str, driveFileId: '', driveFileName: '' };
      }

      case 'MOBILE': {
        const digits = str.replace(/[\s()-]/g, '');
        if (!/^\+?[0-9]{10,15}$/.test(digits)) {
          throw new Error('VALIDATION: "' + field.label + '" must be a valid 10-15 digit mobile number.');
        }
        return { valueText: str, valueJson: str, driveFileId: '', driveFileName: '' };
      }

      case 'DATE': {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) {
          throw new Error('VALIDATION: "' + field.label + '" must be a valid date (YYYY-MM-DD).');
        }
        return { valueText: str, valueJson: str, driveFileId: '', driveFileName: '' };
      }

      case 'TIME': {
        if (!/^\d{2}:\d{2}(:\d{2})?$/.test(str)) {
          throw new Error('VALIDATION: "' + field.label + '" must be a valid time (HH:MM).');
        }
        return { valueText: str, valueJson: str, driveFileId: '', driveFileName: '' };
      }

      case 'DATETIME': {
        if (isNaN(new Date(str).getTime())) {
          throw new Error('VALIDATION: "' + field.label + '" must be a valid date and time.');
        }
        return { valueText: str, valueJson: str, driveFileId: '', driveFileName: '' };
      }

      case 'YES_NO': {
        const norm = str.toLowerCase();
        if (norm !== 'yes' && norm !== 'no' && norm !== 'true' && norm !== 'false') {
          throw new Error('VALIDATION: "' + field.label + '" must be Yes or No.');
        }
        const out = (norm === 'yes' || norm === 'true') ? 'Yes' : 'No';
        return { valueText: out, valueJson: out, driveFileId: '', driveFileName: '' };
      }

      case 'DROPDOWN':
      case 'SINGLE_CHOICE': {
        if (field.options.length > 0 && field.options.indexOf(str) === -1) {
          throw new Error('VALIDATION: "' + field.label + '" has an invalid option "' + str + '".');
        }
        return { valueText: str, valueJson: str, driveFileId: '', driveFileName: '' };
      }

      case 'MULTIPLE_CHOICE':
      case 'CHECKBOX': {
        let arr = [];
        if (Array.isArray(rawValue)) {
          arr = rawValue.map(function (x) { return String(x).trim(); }).filter(Boolean);
        } else if (typeof rawValue === 'boolean') {
          arr = rawValue ? ['Checked'] : [];
        } else {
          arr = str.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
        }
        if (required && arr.length === 0) {
          throw new Error('VALIDATION: "' + field.label + '" requires at least one selection.');
        }
        if (field.options.length > 0) {
          for (let i = 0; i < arr.length; i++) {
            if (field.options.indexOf(arr[i]) === -1) {
              throw new Error('VALIDATION: "' + field.label + '" contains invalid option "' + arr[i] + '".');
            }
          }
        }
        return { valueText: arr.join(', '), valueJson: arr, driveFileId: '', driveFileName: '' };
      }

      case 'COLLEGE_SELECT': {
        const match = catalogs.colleges.find(function (c) {
          return c.college_id === str || c.college_name === str || c.college_code === str;
        });
        if (!match) {
          throw new Error('VALIDATION: "' + field.label + '" must reference a valid active college.');
        }
        return {
          valueText: match.college_name + ' (' + match.college_code + ')',
          valueJson: { college_id: match.college_id, college_code: match.college_code, college_name: match.college_name },
          driveFileId: '',
          driveFileName: ''
        };
      }

      case 'TEACHER_SELECT': {
        const match = catalogs.teachers.find(function (t) {
          return t.teacher_id === str || t.user_id === str || t.full_name === str;
        });
        if (!match) {
          throw new Error('VALIDATION: "' + field.label + '" must reference an authorized active teacher.');
        }
        return {
          valueText: match.full_name + ' (' + (match.designation || 'Teacher') + ')',
          valueJson: { teacher_id: match.teacher_id, user_id: match.user_id, full_name: match.full_name },
          driveFileId: '',
          driveFileName: ''
        };
      }

      case 'SUBJECT_SELECT': {
        const match = catalogs.subjects.find(function (s) {
          return s.subject_id === str || s.subject_code === str || s.subject_name === str;
        });
        if (!match) {
          throw new Error('VALIDATION: "' + field.label + '" must reference an active subject.');
        }
        return {
          valueText: match.subject_name + ' (' + match.subject_code + ')',
          valueJson: { subject_id: match.subject_id, subject_code: match.subject_code, subject_name: match.subject_name },
          driveFileId: '',
          driveFileName: ''
        };
      }

      case 'CLASS_SELECT': {
        const match = catalogs.classes.find(function (c) {
          return c.class_id === str || c.class_code === str || c.class_name === str;
        });
        if (!match) {
          throw new Error('VALIDATION: "' + field.label + '" must reference an active class.');
        }
        return {
          valueText: match.class_name,
          valueJson: { class_id: match.class_id, class_code: match.class_code, class_name: match.class_name },
          driveFileId: '',
          driveFileName: ''
        };
      }

      case 'FILE_UPLOAD':
      case 'IMAGE_UPLOAD': {
        const obj = typeof rawValue === 'object' && rawValue !== null ? rawValue : { file_id: str };
        const fileId = String(obj.file_id || obj.drive_file_id || '').trim();
        if (!fileId) {
          throw new Error('VALIDATION: "' + field.label + '" requires an uploaded file reference.');
        }
        let driveFile = null;
        try {
          driveFile = DriveApp.getFileById(fileId);
        } catch (_err) {
          driveFile = null;
        }
        if (!driveFile) {
          throw new Error('VALIDATION: Uploaded file for "' + field.label + '" was not found.');
        }
        const meta = this.safeJson_(driveFile.getDescription(), {});
        if (meta && meta.form_id && String(meta.form_id) !== String(formId)) {
          throw new Error('VALIDATION: Uploaded file for "' + field.label + '" belongs to another form.');
        }
        const fileMime = String(driveFile.getMimeType() || obj.mime_type || '').toLowerCase();
        if (field.field_type === 'IMAGE_UPLOAD' && fileMime && this.ALLOWED_IMG_MIMES_.indexOf(fileMime) === -1) {
          throw new Error('VALIDATION: "' + field.label + '" requires an image file (PNG, JPG, WEBP, or GIF).');
        }
        const fileName = String(driveFile.getName() || obj.file_name || 'attachment');
        return {
          valueText: fileName,
          valueJson: {
            file_id: fileId,
            file_name: fileName,
            mime_type: fileMime || 'application/octet-stream',
            size_bytes: driveFile.getSize()
          },
          driveFileId: fileId,
          driveFileName: fileName
        };
      }

      default:
        return { valueText: str, valueJson: rawValue, driveFileId: '', driveFileName: '' };
    }
  },

  notifyFormPublished_: function (formId, title, scopeLevel, ownerCollegeId, assignments, deadlineAt) {
    const deadlineText = deadlineAt ? (' Deadline: ' + String(deadlineAt).slice(0, 16).replace('T', ' ') + '.') : '';
    if (scopeLevel === 'DISTRICT') {
      const isAll = assignments.some(function (a) { return a.target_type === 'ALL_COLLEGES'; });
      if (isAll) {
        AuditNotificationService.writeNotification({
          recipient_role: 'COLLEGE_CONTROLLER',
          title: 'New District Form Published: ' + title,
          message: 'District Focal Person published a district-wide form.' + deadlineText,
          category: 'FORM',
          reference_id: formId
        });
      } else {
        assignments.forEach(function (a) {
          if (a.target_college_id) {
            AuditNotificationService.writeNotification({
              recipient_role: 'COLLEGE_CONTROLLER',
              college_id: a.target_college_id,
              title: 'New District Form Assigned: ' + title,
              message: 'Your college has been assigned a new district form.' + deadlineText,
              category: 'FORM',
              reference_id: formId
            });
          }
        });
      }
    } else if (ownerCollegeId) {
      const isAllTeachers = assignments.some(function (a) { return a.target_type === 'ALL_COLLEGE_TEACHERS'; });
      if (isAllTeachers) {
        AuditNotificationService.writeNotification({
          recipient_role: 'TEACHER',
          college_id: ownerCollegeId,
          title: 'New College Form Published: ' + title,
          message: 'College Controller published a form for faculty.' + deadlineText,
          category: 'FORM',
          reference_id: formId
        });
      } else {
        assignments.forEach(function (a) {
          if (a.target_user_id) {
            AuditNotificationService.writeNotification({
              recipient_user_id: a.target_user_id,
              college_id: ownerCollegeId,
              title: 'New Form Assigned: ' + title,
              message: 'College Controller assigned a form to your account.' + deadlineText,
              category: 'FORM',
              reference_id: formId
            });
          }
        });
      }
    }
  },

  computeAssignedTargets_: function (form, activeColleges, activeUsers) {
    if (form.scope_level === 'DISTRICT') {
      const isAll = form.assignments.some(function (a) { return a.target_type === 'ALL_COLLEGES'; });
      const assignedCols = isAll
        ? activeColleges
        : activeColleges.filter(function (c) {
            return form.assignments.some(function (a) {
              return a.target_type === 'COLLEGES' && String(a.target_college_id) === String(c.college_id);
            });
          });
      return {
        totalAssigned: assignedCols.length,
        assignedColleges: assignedCols
      };
    }
    const isAllTeachers = form.assignments.some(function (a) { return a.target_type === 'ALL_COLLEGE_TEACHERS'; });
    let totalAssigned = 0;
    if (isAllTeachers && form.owner_college_id) {
      totalAssigned = activeUsers.filter(function (u) {
        return String(u.college_id) === String(form.owner_college_id) && String(u.role) === 'TEACHER';
      }).length;
    } else {
      const targetUserSet = {};
      form.assignments.forEach(function (a) {
        if (a.target_user_id) targetUserSet[String(a.target_user_id)] = true;
      });
      totalAssigned = Object.keys(targetUserSet).length;
    }
    return {
      totalAssigned: totalAssigned,
      assignedColleges: []
    };
  },

  buildCatalogs_: function (caller) {
    const isDistrict = caller.role === 'SYSTEM_ADMIN' || caller.role === 'DISTRICT_FOCAL_PERSON';
    const colleges = SheetRepository.readAll('Colleges')
      .filter(function (c) {
        if (!SheetRepository.isTrue(c.is_active)) return false;
        return isDistrict ? true : String(c.college_id) === String(caller.college_id);
      })
      .map(function (c) {
        return {
          college_id: String(c.college_id),
          college_code: String(c.college_code),
          college_name: String(c.college_name),
          tehsil: String(c.tehsil || '')
        };
      });

    const usersById = {};
    SheetRepository.readAll('Users').forEach(function (u) {
      usersById[String(u.user_id)] = u;
    });

    const teachers = [];
    SheetRepository.readAll('Teachers').forEach(function (t) {
      if (!SheetRepository.isTrue(t.is_active)) return;
      if (!isDistrict && String(t.college_id) !== String(caller.college_id)) return;
      const u = usersById[String(t.user_id)];
      if (!u || !SheetRepository.isTrue(u.is_active)) return;
      teachers.push({
        user_id: String(u.user_id),
        teacher_id: String(t.teacher_id),
        full_name: String(u.full_name),
        username: String(u.username),
        college_id: String(t.college_id),
        designation: String(t.designation || '')
      });
    });

    const subjects = SheetRepository.readAll('Subjects')
      .filter(function (s) { return SheetRepository.isTrue(s.is_active); })
      .map(function (s) {
        return {
          subject_id: String(s.subject_id),
          subject_code: String(s.subject_code),
          subject_name: String(s.subject_name)
        };
      });

    const classes = SheetRepository.readAll('Classes')
      .filter(function (c) { return SheetRepository.isTrue(c.is_active); })
      .map(function (c) {
        return {
          class_id: String(c.class_id),
          class_code: String(c.class_code),
          class_name: String(c.class_name),
          year_level: Number(c.year_level || 1)
        };
      });

    return { colleges: colleges, teachers: teachers, subjects: subjects, classes: classes };
  },

  canManage_: function (form, caller) {
    if (caller.role === 'SYSTEM_ADMIN') return true;
    if (caller.role === 'DISTRICT_FOCAL_PERSON') return form.scope_level === 'DISTRICT';
    if (caller.role === 'COLLEGE_CONTROLLER') {
      return form.scope_level === 'COLLEGE' && Boolean(caller.college_id) && form.owner_college_id === caller.college_id;
    }
    return false;
  },

  isAssigned_: function (form, caller) {
    if (form.scope_level === 'DISTRICT') {
      if (caller.role !== 'COLLEGE_CONTROLLER' || !caller.college_id) return false;
      return form.assignments.some(function (a) {
        return a.target_type === 'ALL_COLLEGES' || (a.target_type === 'COLLEGES' && a.target_college_id === caller.college_id);
      });
    }
    if (!caller.college_id || caller.college_id !== form.owner_college_id) return false;
    if (caller.role === 'TEACHER') {
      return form.assignments.some(function (a) {
        return a.target_type === 'ALL_COLLEGE_TEACHERS' || (a.target_type === 'USERS' && a.target_user_id === caller.user_id);
      });
    }
    if (caller.role === 'COLLEGE_CONTROLLER') {
      return form.assignments.some(function (a) {
        return a.target_type === 'USERS' && a.target_user_id === caller.user_id;
      });
    }
    return false;
  },

  hydrateAllForms_: function (caller) {
    const templates = SheetRepository.readAll('Form_Templates');
    const allFields = SheetRepository.readAll('Form_Fields');
    const allAssignments = SheetRepository.readAll('Form_Assignments');
    const allSubmissions = SheetRepository.readAll('Form_Submissions');
    const colleges = SheetRepository.readAll('Colleges');
    const users = SheetRepository.readAll('Users');

    const activeColleges = colleges.filter(function (c) { return SheetRepository.isTrue(c.is_active); });
    const activeUsers = users.filter(function (u) { return SheetRepository.isTrue(u.is_active); });

    const collegeMap = {};
    colleges.forEach(function (c) { collegeMap[String(c.college_id)] = c; });
    const userMap = {};
    users.forEach(function (u) { userMap[String(u.user_id)] = u; });

    return templates.map(function (row) {
      const formId = String(row.form_id);
      const rawSec = FormService.safeJson_(row.sections_json, []);
      const sections = rawSec.length > 0 ? rawSec : [{ section_id: 'sec_1', title: 'General Information', description: '', order: 0, is_repeatable: false, max_repeats: 10 }];

      const fields = allFields
        .filter(function (f) { return String(f.form_id) === formId; })
        .sort(function (a, b) { return Number(a.field_order || 0) - Number(b.field_order || 0); })
        .map(function (f, idx) {
          return {
            field_id: String(f.field_id),
            form_id: formId,
            section_id: String(f.section_id || sections[0].section_id),
            field_order: Number(f.field_order !== undefined ? f.field_order : idx),
            field_key: String(f.field_key),
            label: String(f.label),
            field_type: String(f.field_type),
            placeholder: String(f.placeholder || ''),
            help_text: String(f.help_text || ''),
            default_value: String(f.default_value || ''),
            is_required: SheetRepository.isTrue(f.is_required),
            options: FormService.safeJson_(f.options_json, []),
            validation: FormService.safeJson_(f.validation_json, {}),
            conditional: FormService.safeJson_(f.conditional_json, {}),
            created_at: String(f.created_at || '')
          };
        });

      const assignments = allAssignments
        .filter(function (a) { return String(a.form_id) === formId && String(a.status || 'ACTIVE') === 'ACTIVE'; })
        .map(function (a) {
          return {
            form_assignment_id: String(a.form_assignment_id),
            form_id: formId,
            target_type: String(a.target_type),
            target_college_id: a.target_college_id ? String(a.target_college_id) : null,
            target_user_id: a.target_user_id ? String(a.target_user_id) : null,
            status: String(a.status || 'ACTIVE'),
            assigned_by: String(a.assigned_by || ''),
            assigned_at: String(a.assigned_at || '')
          };
        });

      const ownerCol = row.owner_college_id ? collegeMap[String(row.owner_college_id)] : null;
      const creator = userMap[String(row.created_by)] || {};
      const formObj = {
        form_id: formId,
        title: String(row.title),
        description: String(row.description || ''),
        instructions: String(row.instructions || ''),
        scope_level: String(row.scope_level),
        owner_role: String(row.owner_role || 'DISTRICT_FOCAL_PERSON'),
        owner_college_id: row.owner_college_id ? String(row.owner_college_id) : null,
        owner_college_name: ownerCol ? String(ownerCol.college_name) : null,
        created_by: String(row.created_by),
        created_by_name: String(creator.full_name || row.created_by),
        status: String(row.status || 'DRAFT'),
        is_mandatory: row.is_mandatory === '' ? true : SheetRepository.isTrue(row.is_mandatory),
        allow_multiple_submissions: SheetRepository.isTrue(row.allow_multiple_submissions),
        allow_edit_before_deadline: SheetRepository.isTrue(row.allow_edit_before_deadline),
        is_multipage: SheetRepository.isTrue(row.is_multipage),
        version: Number(row.version || 1),
        sections: sections,
        fields: fields,
        assignments: assignments,
        version_history: FormService.safeJson_(row.version_history_json, []),
        deadline_at: row.deadline_at ? String(row.deadline_at) : null,
        published_at: row.published_at ? String(row.published_at) : null,
        closed_at: row.closed_at ? String(row.closed_at) : null,
        created_at: String(row.created_at),
        updated_at: String(row.updated_at)
      };

      // Populate submission completion statistics for managers
      const targets = FormService.computeAssignedTargets_(formObj, activeColleges, activeUsers);
      const submittedRows = allSubmissions.filter(function (s) {
        return String(s.form_id) === formId && String(s.status) === 'SUBMITTED';
      });
      const uniqEntities = {};
      submittedRows.forEach(function (s) {
        const key = formObj.scope_level === 'DISTRICT'
          ? String(s.college_id || s.submitted_by_user_id)
          : String(s.submitted_by_user_id);
        uniqEntities[key] = true;
      });
      const totalSubmitted = Object.keys(uniqEntities).length;
      formObj.total_assigned = targets.totalAssigned;
      formObj.total_submitted = totalSubmitted;
      formObj.submission_percentage = targets.totalAssigned > 0
        ? Number(((Math.min(totalSubmitted, targets.totalAssigned) / targets.totalAssigned) * 100).toFixed(1))
        : 0;

      if (caller) {
        formObj.can_manage = FormService.canManage_(formObj, caller);
        formObj.is_assigned_to_me = FormService.isAssigned_(formObj, caller);
        const mySubs = allSubmissions
          .filter(function (s) { return String(s.form_id) === formId && String(s.submitted_by_user_id) === String(caller.user_id); })
          .sort(function (a, b) { return String(b.updated_at).localeCompare(String(a.updated_at)); });
        formObj.my_submissions_count = mySubs.filter(function (s) { return String(s.status) === 'SUBMITTED'; }).length;
        formObj.my_latest_submission = mySubs.length > 0 ? {
          form_submission_id: String(mySubs[0].form_submission_id),
          status: String(mySubs[0].status),
          submitted_at: mySubs[0].submitted_at ? String(mySubs[0].submitted_at) : null,
          updated_at: String(mySubs[0].updated_at),
          form_version: Number(mySubs[0].form_version || 1)
        } : null;
      }

      return formObj;
    });
  },

  catalogs: function (token) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER']);
    return this.buildCatalogs_(auth.user);
  },

  list: function (token) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER']);
    const caller = auth.user;
    const all = this.hydrateAllForms_(caller).sort(function (a, b) {
      return String(b.updated_at).localeCompare(String(a.updated_at));
    });
    const managed = [];
    const assigned = [];

    all.forEach(function (f) {
      if (f.can_manage) {
        if (caller.role === 'SYSTEM_ADMIN' || caller.role === 'DISTRICT_FOCAL_PERSON') {
          if (f.scope_level === 'DISTRICT' || caller.role === 'SYSTEM_ADMIN') managed.push(f);
        } else {
          managed.push(f);
        }
      }
      if (f.is_assigned_to_me && (f.status === 'PUBLISHED' || (f.status === 'CLOSED' && f.my_latest_submission))) {
        assigned.push(f);
      }
    });

    return { managed_forms: managed, assigned_forms: assigned };
  },

  get: function (token, payload) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER']);
    const caller = auth.user;
    const formId = String((payload && payload.form_id) || '').trim();
    if (!formId) throw new Error('VALIDATION: form_id is required.');

    const form = this.hydrateAllForms_(caller).find(function (f) { return f.form_id === formId; });
    if (!form) throw new Error('NOT_FOUND: Form template not found.');

    const ownSubs = SheetRepository.readAll('Form_Submissions')
      .filter(function (s) { return String(s.form_id) === formId && String(s.submitted_by_user_id) === String(caller.user_id); })
      .sort(function (a, b) { return String(b.updated_at).localeCompare(String(a.updated_at)); });

    if (!form.can_manage && !form.is_assigned_to_me && ownSubs.length === 0) {
      throw new Error('FORBIDDEN: You are not authorized to access this form.');
    }

    const colObj = caller.college_id
      ? SheetRepository.readAll('Colleges').find(function (c) { return String(c.college_id) === String(caller.college_id); })
      : null;

    const allResp = SheetRepository.readAll('Form_Responses').filter(function (r) { return String(r.form_id) === formId; });
    const deadlinePassed = form.deadline_at ? Date.now() > new Date(form.deadline_at).getTime() : false;

    const mySubmissions = ownSubs.map(function (sr) {
      const subId = String(sr.form_submission_id);
      const answers = {};
      allResp.forEach(function (rr) {
        if (String(rr.form_submission_id) === subId) {
          answers[String(rr.field_key)] = {
            field_id: String(rr.field_id),
            field_key: String(rr.field_key),
            value_text: String(rr.value_text || ''),
            value_json: FormService.safeJson_(rr.value_json, rr.value_text || ''),
            drive_file_id: rr.drive_file_id ? String(rr.drive_file_id) : null,
            drive_file_name: rr.drive_file_name ? String(rr.drive_file_name) : null
          };
        }
      });
      return {
        form_submission_id: subId,
        form_id: formId,
        submitted_by_user_id: String(sr.submitted_by_user_id),
        submitted_by_name: String(caller.full_name),
        submitted_by_username: String(caller.username),
        submitted_by_role: String(caller.role),
        college_id: sr.college_id ? String(sr.college_id) : null,
        college_code: colObj ? String(colObj.college_code) : null,
        college_name: colObj ? String(colObj.college_name) : null,
        status: String(sr.status),
        form_version: Number(sr.form_version || 1),
        submitted_at: sr.submitted_at ? String(sr.submitted_at) : null,
        updated_at: String(sr.updated_at),
        can_edit: form.status === 'PUBLISHED' && !deadlinePassed && (String(sr.status) === 'DRAFT' || form.allow_edit_before_deadline),
        answers: answers,
        schema_snapshot: FormService.safeJson_(sr.schema_snapshot_json, null)
      };
    });

    const activeDraft = mySubmissions.find(function (s) { return s.status === 'DRAFT'; }) || null;
    return {
      form: form,
      my_submissions: mySubmissions,
      active_draft: activeDraft,
      catalogs: this.buildCatalogs_(caller)
    };
  },

  save: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
    const caller = auth.user;
    const p = payload || {};
    const incomingId = p.form_id ? String(p.form_id).trim() : '';
    const existing = incomingId ? this.hydrateAllForms_(caller).find(function (f) { return f.form_id === incomingId; }) : null;
    if (incomingId && !existing) throw new Error('NOT_FOUND: Form template not found.');

    const title = String(p.title || '').trim();
    if (!title) throw new Error('VALIDATION: Form title is required.');

    let scopeLevel = 'DISTRICT';
    let ownerCollegeId = null;
    if (caller.role === 'COLLEGE_CONTROLLER') {
      if (!caller.college_id) throw new Error('FORBIDDEN: Controller account is missing college linkage.');
      if (p.scope_level && String(p.scope_level).toUpperCase() === 'DISTRICT') {
        throw new Error('FORBIDDEN: College Controllers cannot create district-level forms.');
      }
      if (p.owner_college_id && String(p.owner_college_id) !== String(caller.college_id)) {
        throw new Error('FORBIDDEN: College Controllers cannot create forms for another college.');
      }
      if (existing && (existing.scope_level !== 'COLLEGE' || existing.owner_college_id !== String(caller.college_id))) {
        throw new Error('FORBIDDEN: Cannot modify another college or district form.');
      }
      scopeLevel = 'COLLEGE';
      ownerCollegeId = String(caller.college_id);
    } else {
      const reqScope = String(p.scope_level || (existing ? existing.scope_level : 'DISTRICT')).toUpperCase();
      scopeLevel = reqScope === 'COLLEGE' && caller.role === 'SYSTEM_ADMIN' ? 'COLLEGE' : 'DISTRICT';
      ownerCollegeId = scopeLevel === 'COLLEGE' && p.owner_college_id ? String(p.owner_college_id) : null;
    }

    const rawSections = Array.isArray(p.sections) ? p.sections : [];
    const sections = rawSections.length > 0
      ? rawSections.map(function (s, idx) {
          return {
            section_id: String(s.section_id || ('sec_' + (idx + 1))).trim(),
            title: String(s.title || ('Section ' + (idx + 1))).trim(),
            description: String(s.description || '').trim(),
            order: idx,
            is_repeatable: Boolean(s.is_repeatable),
            max_repeats: Math.min(50, Math.max(1, Number(s.max_repeats || 10)))
          };
        })
      : [{ section_id: 'sec_1', title: 'General Information', description: '', order: 0, is_repeatable: false, max_repeats: 10 }];

    const sectionSet = {};
    sections.forEach(function (s) { sectionSet[s.section_id] = true; });

    const rawFields = Array.isArray(p.fields) ? p.fields : [];
    if (rawFields.length === 0) throw new Error('VALIDATION: Add at least one question before saving.');

    const usedKeys = {};
    const fields = rawFields.map(function (rf, idx) {
      const ftype = String(rf.field_type || 'SHORT_TEXT').toUpperCase();
      if (FormService.VALID_TYPES_.indexOf(ftype) === -1) {
        throw new Error('VALIDATION: Unsupported field type ' + ftype);
      }
      if (scopeLevel === 'COLLEGE' && ftype === 'COLLEGE_SELECT') {
        throw new Error('VALIDATION: College Selection field is allowed on district-level forms only.');
      }
      const label = String(rf.label || '').trim();
      if (!label) throw new Error('VALIDATION: Field #' + (idx + 1) + ' is missing a label.');

      let key = FormService.sanitizeKey_(String(rf.field_key || label), idx);
      while (usedKeys[key]) key = key + '_' + (idx + 1);
      usedKeys[key] = true;

      const options = Array.isArray(rf.options) ? rf.options.map(function (o) { return String(o).trim(); }).filter(Boolean) : [];
      if (FormService.CHOICE_TYPES_.indexOf(ftype) !== -1 && ftype !== 'CHECKBOX' && options.length === 0) {
        throw new Error('VALIDATION: "' + label + '" requires at least one option.');
      }
      return {
        field_id: rf.field_id ? String(rf.field_id).trim() : ('FLD-' + Utilities.getUuid().slice(0, 10)),
        section_id: rf.section_id && sectionSet[String(rf.section_id)] ? String(rf.section_id) : sections[0].section_id,
        field_order: idx,
        field_key: key,
        label: label,
        field_type: ftype,
        placeholder: String(rf.placeholder || '').trim(),
        help_text: String(rf.help_text || '').trim(),
        default_value: rf.default_value !== undefined && rf.default_value !== null ? String(rf.default_value) : '',
        is_required: FormService.NON_INPUT_TYPES_.indexOf(ftype) !== -1 ? false : Boolean(rf.is_required),
        options: options,
        validation: rf.validation || {},
        conditional: rf.conditional || {}
      };
    });

    const rawAssignments = Array.isArray(p.assignments) ? p.assignments : [];
    const assignments = [];
    if (scopeLevel === 'DISTRICT') {
      if (rawAssignments.length === 0 || rawAssignments.some(function (a) { return String(a.target_type) === 'ALL_COLLEGES'; })) {
        assignments.push({ target_type: 'ALL_COLLEGES', target_college_id: '', target_user_id: '' });
      } else {
        const validCols = {};
        SheetRepository.readAll('Colleges').forEach(function (c) { validCols[String(c.college_id)] = true; });
        const seen = {};
        rawAssignments.forEach(function (a) {
          const cid = String(a.target_college_id || '').trim();
          if (!cid || !validCols[cid]) throw new Error('VALIDATION: Assigned college does not exist: ' + cid);
          if (!seen[cid]) {
            seen[cid] = true;
            assignments.push({ target_type: 'COLLEGES', target_college_id: cid, target_user_id: '' });
          }
        });
      }
    } else {
      if (rawAssignments.some(function (a) { return String(a.target_type) === 'ALL_COLLEGES' || String(a.target_type) === 'COLLEGES'; })) {
        throw new Error('FORBIDDEN: College-level forms cannot target external colleges.');
      }
      if (rawAssignments.length === 0 || rawAssignments.some(function (a) { return String(a.target_type) === 'ALL_COLLEGE_TEACHERS'; })) {
        assignments.push({ target_type: 'ALL_COLLEGE_TEACHERS', target_college_id: ownerCollegeId, target_user_id: '' });
      } else {
        const validUsers = {};
        SheetRepository.readAll('Users').forEach(function (u) {
          if (String(u.college_id) === ownerCollegeId && SheetRepository.isTrue(u.is_active)) validUsers[String(u.user_id)] = true;
        });
        const seenU = {};
        rawAssignments.forEach(function (a) {
          const uid = String(a.target_user_id || '').trim();
          if (!uid || !validUsers[uid]) throw new Error('FORBIDDEN: Assigned user does not belong to your college.');
          if (!seenU[uid]) {
            seenU[uid] = true;
            assignments.push({ target_type: 'USERS', target_college_id: ownerCollegeId, target_user_id: uid });
          }
        });
      }
    }

    const now = new Date().toISOString();
    const formId = existing ? existing.form_id : ('FRM-' + Utilities.getUuid().slice(0, 10));
    const publishNow = Boolean(p.publish_now);
    const wasPublished = Boolean(existing && existing.status === 'PUBLISHED');
    let nextStatus = existing ? existing.status : 'DRAFT';
    let nextVersion = existing ? existing.version : 1;
    const versionHistory = existing ? existing.version_history.slice() : [];
    let publishedAt = existing ? (existing.published_at || '') : '';
    const closedAt = existing ? (existing.closed_at || '') : '';

    if (wasPublished) {
      if (!versionHistory.some(function (v) { return v.version === existing.version; })) {
        versionHistory.push({
          version: existing.version,
          published_at: existing.published_at || existing.updated_at,
          published_by: existing.created_by,
          title: existing.title,
          sections: existing.sections,
          fields: existing.fields
        });
      }
      nextVersion = existing.version + 1;
      publishedAt = now;
    } else if (publishNow) {
      nextStatus = 'PUBLISHED';
      publishedAt = now;
    }

    if (nextStatus === 'PUBLISHED' && !versionHistory.some(function (v) { return v.version === nextVersion; })) {
      versionHistory.push({
        version: nextVersion,
        published_at: now,
        published_by: caller.user_id,
        title: title,
        sections: sections,
        fields: fields
      });
    }

    const deadlineAtStr = p.deadline_at ? String(p.deadline_at).trim() : '';
    const templateRec = {
      form_id: formId,
      title: title,
      description: String(p.description || '').trim(),
      instructions: String(p.instructions || '').trim(),
      scope_level: scopeLevel,
      owner_role: caller.role,
      owner_college_id: ownerCollegeId || '',
      created_by: existing ? existing.created_by : caller.user_id,
      status: nextStatus,
      is_mandatory: (p.is_mandatory === undefined ? true : Boolean(p.is_mandatory)) ? 'TRUE' : 'FALSE',
      allow_multiple_submissions: Boolean(p.allow_multiple_submissions) ? 'TRUE' : 'FALSE',
      allow_edit_before_deadline: Boolean(p.allow_edit_before_deadline) ? 'TRUE' : 'FALSE',
      is_multipage: Boolean(p.is_multipage) ? 'TRUE' : 'FALSE',
      version: nextVersion,
      version_history_json: JSON.stringify(versionHistory),
      sections_json: JSON.stringify(sections),
      deadline_at: deadlineAtStr,
      published_at: publishedAt,
      closed_at: closedAt,
      created_at: existing ? existing.created_at : now,
      updated_at: now
    };

    if (existing) {
      SheetRepository.updateRowByKey('Form_Templates', 'form_id', formId, templateRec);
    } else {
      SheetRepository.appendRow('Form_Templates', templateRec);
    }

    SheetRepository.replaceWhere('Form_Fields', function (row) {
      return String(row.form_id) === String(formId);
    }, fields.map(function (f) {
      return {
        field_id: f.field_id,
        form_id: formId,
        section_id: f.section_id,
        field_order: f.field_order,
        field_key: f.field_key,
        label: f.label,
        field_type: f.field_type,
        placeholder: f.placeholder,
        help_text: f.help_text,
        default_value: f.default_value,
        is_required: f.is_required ? 'TRUE' : 'FALSE',
        options_json: JSON.stringify(f.options),
        validation_json: JSON.stringify(f.validation),
        conditional_json: JSON.stringify(f.conditional),
        created_at: now
      };
    }));

    SheetRepository.replaceWhere('Form_Assignments', function (row) {
      return String(row.form_id) === String(formId);
    }, assignments.map(function (a) {
      return {
        form_assignment_id: 'FAS-' + Utilities.getUuid().slice(0, 10),
        form_id: formId,
        target_type: a.target_type,
        target_college_id: a.target_college_id || '',
        target_user_id: a.target_user_id || '',
        status: 'ACTIVE',
        assigned_by: caller.user_id,
        assigned_at: now
      };
    }));

    if (publishNow && !wasPublished) {
      this.notifyFormPublished_(formId, title, scopeLevel, ownerCollegeId, assignments, deadlineAtStr || null);
    }

    AuditNotificationService.log(
      caller,
      existing ? 'FORM_UPDATED' : 'FORM_CREATED',
      'Form_Templates',
      formId,
      (existing ? 'Updated ' : 'Created ') + scopeLevel + ' form "' + title + '" (v' + nextVersion + ')',
      { college_id: ownerCollegeId || '' },
      ipHash
    );

    return this.hydrateAllForms_(caller).find(function (f) { return f.form_id === formId; });
  },

  setStatus: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
    const caller = auth.user;
    const formId = String((payload && payload.form_id) || '').trim();
    const targetStatus = String((payload && payload.status) || '').toUpperCase();
    if (!formId || ['DRAFT', 'PUBLISHED', 'CLOSED'].indexOf(targetStatus) === -1) {
      throw new Error('VALIDATION: form_id and valid status are required.');
    }

    const form = this.hydrateAllForms_(caller).find(function (f) { return f.form_id === formId; });
    if (!form) throw new Error('NOT_FOUND: Form template not found.');
    if (!this.canManage_(form, caller)) throw new Error('FORBIDDEN: Cannot modify this form.');
    if (targetStatus === 'PUBLISHED' && form.fields.length === 0) {
      throw new Error('VALIDATION: Cannot publish a form with zero fields.');
    }

    const now = new Date().toISOString();
    let publishedAt = form.published_at || '';
    let closedAt = form.closed_at || '';
    const versionHistory = form.version_history.slice();

    if (targetStatus === 'PUBLISHED') {
      publishedAt = now;
      closedAt = '';
      if (!versionHistory.some(function (v) { return v.version === form.version; })) {
        versionHistory.push({
          version: form.version,
          published_at: now,
          published_by: caller.user_id,
          title: form.title,
          sections: form.sections,
          fields: form.fields
        });
      }
    } else if (targetStatus === 'CLOSED') {
      closedAt = now;
    }

    SheetRepository.updateRowByKey('Form_Templates', 'form_id', formId, {
      status: targetStatus,
      published_at: publishedAt,
      closed_at: closedAt,
      version_history_json: JSON.stringify(versionHistory),
      updated_at: now
    });

    if (targetStatus === 'PUBLISHED' && form.status !== 'PUBLISHED') {
      this.notifyFormPublished_(formId, form.title, form.scope_level, form.owner_college_id, form.assignments, form.deadline_at);
    }

    AuditNotificationService.log(caller, 'FORM_STATUS_' + targetStatus, 'Form_Templates', formId, 'Changed form status to ' + targetStatus, { college_id: form.owner_college_id || '' }, ipHash);
    return this.hydrateAllForms_(caller).find(function (f) { return f.form_id === formId; });
  },

  uploadFile: function (token, payload) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER']);
    const caller = auth.user;
    const formId = String((payload && payload.form_id) || '').trim();
    const fieldType = String((payload && payload.field_type) || 'FILE_UPLOAD').toUpperCase();
    const fileName = this.sanitizeFileName_(payload && payload.file_name);
    const mimeType = String((payload && payload.mime_type) || 'application/octet-stream').toLowerCase();
    const rawB64 = String((payload && payload.data_base64) || '').trim();

    if (!formId || !rawB64) throw new Error('VALIDATION: form_id and file content are required.');
    const form = this.hydrateAllForms_(caller).find(function (f) { return f.form_id === formId; });
    if (!form) throw new Error('NOT_FOUND: Form template not found.');
    if (!form.can_manage && !(form.status === 'PUBLISHED' && form.is_assigned_to_me)) {
      throw new Error('FORBIDDEN: Not authorized to upload files to this form.');
    }

    const cleanB64 = rawB64.indexOf(',') !== -1 ? rawB64.split(',').pop() : rawB64;
    const bytes = Utilities.base64Decode(cleanB64);
    const maxMb = Math.max(1, Number(this.getSetting_('max_upload_mb', '5')) || 5);
    if (bytes.length === 0 || bytes.length > maxMb * 1024 * 1024) {
      throw new Error('VALIDATION: File is empty or exceeds ' + maxMb + ' MB limit.');
    }

    const ext = fileName.indexOf('.') !== -1 ? fileName.split('.').pop().toLowerCase() : '';
    if (this.ALLOWED_EXT_.indexOf(ext) === -1) {
      throw new Error('VALIDATION: Unsupported file format.');
    }
    if (fieldType === 'IMAGE_UPLOAD' && this.ALLOWED_IMG_MIMES_.indexOf(mimeType) === -1) {
      throw new Error('VALIDATION: Image upload requires PNG, JPG, WEBP, or GIF.');
    }

    const rootId = ensureDriveFolderHierarchy_();
    const rootFolder = DriveApp.getFolderById(rootId);
    const it = rootFolder.getFoldersByName('FormUploads');
    const uploadsFolder = it.hasNext() ? it.next() : rootFolder.createFolder('FormUploads');
    const blob = Utilities.newBlob(bytes, mimeType, fileName);
    const driveFile = uploadsFolder.createFile(blob);
    driveFile.setDescription(JSON.stringify({ form_id: formId, uploaded_by: caller.user_id, college_id: caller.college_id || '' }));

    AuditNotificationService.log(caller, 'FORM_FILE_UPLOADED', 'Form_Uploads', driveFile.getId(), 'Uploaded form attachment ' + fileName, { form_id: formId, college_id: caller.college_id || '' }, '');

    return {
      file_id: driveFile.getId(),
      file_name: fileName,
      mime_type: mimeType,
      size_bytes: bytes.length
    };
  },

  getFile: function (token, payload) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER']);
    const caller = auth.user;
    const fileId = String((payload && payload.file_id) || '').trim();
    if (!fileId) throw new Error('VALIDATION: file_id is required.');

    let file = null;
    try {
      file = DriveApp.getFileById(fileId);
    } catch (_e) {
      file = null;
    }
    if (!file) throw new Error('NOT_FOUND: Attachment not found.');

    const meta = this.safeJson_(file.getDescription(), {});
    const formId = String(meta.form_id || '');
    if (!formId) throw new Error('FORBIDDEN: File metadata missing form reference.');

    const form = this.hydrateAllForms_(caller).find(function (f) { return f.form_id === formId; });
    if (!form) throw new Error('NOT_FOUND: Associated form not found.');
    const isUploader = String(meta.uploaded_by) === String(caller.user_id);
    if (!isUploader && !this.canManage_(form, caller)) {
      throw new Error('FORBIDDEN: Not authorized to download this file.');
    }

    const blob = file.getBlob();
    return {
      file_id: fileId,
      file_name: file.getName(),
      mime_type: blob.getContentType(),
      size_bytes: file.getSize(),
      data_base64: Utilities.base64Encode(blob.getBytes())
    };
  },

  submit: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER']);
    const caller = auth.user;
    const p = payload || {};
    const formId = String(p.form_id || '').trim();
    const mode = String(p.mode || 'SUBMIT').toUpperCase() === 'DRAFT' ? 'DRAFT' : 'SUBMIT';
    const reqSubId = p.form_submission_id ? String(p.form_submission_id).trim() : '';

    if (!formId) throw new Error('VALIDATION: form_id is required.');
    const form = this.hydrateAllForms_(caller).find(function (f) { return f.form_id === formId; });
    if (!form) throw new Error('NOT_FOUND: Form template not found.');
    if (form.status !== 'PUBLISHED') throw new Error('VALIDATION: Form is not open for submissions.');
    if (!this.isAssigned_(form, caller)) throw new Error('FORBIDDEN: This form is not assigned to your account or college.');

    const allowLate = this.getSetting_('allow_late_submissions', 'false') === 'true';
    const deadlinePassed = form.deadline_at ? Date.now() > new Date(form.deadline_at).getTime() : false;
    if (mode === 'SUBMIT' && deadlinePassed && !allowLate) {
      throw new Error('VALIDATION: Submission deadline has passed.');
    }

    const allSubs = SheetRepository.readAll('Form_Submissions').filter(function (s) { return String(s.form_id) === formId; });
    let targetSub = reqSubId ? allSubs.find(function (s) { return String(s.form_submission_id) === reqSubId; }) : null;
    if (reqSubId && !targetSub) throw new Error('NOT_FOUND: Submission record not found.');
    if (targetSub && String(targetSub.submitted_by_user_id) !== String(caller.user_id)) {
      throw new Error('FORBIDDEN: Cannot modify another user submission.');
    }
    if (targetSub && String(targetSub.status) === 'SUBMITTED' && (!form.allow_edit_before_deadline || (deadlinePassed && !allowLate))) {
      throw new Error('VALIDATION: Editing submitted responses is locked.');
    }
    if (!targetSub && !form.allow_multiple_submissions && mode === 'SUBMIT') {
      const prior = allSubs.find(function (s) {
        if (String(s.status) !== 'SUBMITTED') return false;
        return form.scope_level === 'DISTRICT' && caller.college_id
          ? String(s.college_id) === String(caller.college_id)
          : String(s.submitted_by_user_id) === String(caller.user_id);
      });
      if (prior) throw new Error('VALIDATION: Duplicate submission blocked.');
    }
    if (!targetSub && !form.allow_multiple_submissions) {
      targetSub = allSubs.find(function (s) {
        return String(s.submitted_by_user_id) === String(caller.user_id) && String(s.status) === 'DRAFT';
      }) || null;
    }

    const catalogs = this.buildCatalogs_(caller);
    const rawAnswers = p.answers || {};
    const rawRepeatSections = p.repeat_sections || {};
    const sectionById = {};
    form.sections.forEach(function (sec) { sectionById[sec.section_id] = sec; });

    const answersByKey = {};
    form.fields.forEach(function (f) {
      if (rawAnswers[f.field_key] !== undefined) answersByKey[f.field_key] = rawAnswers[f.field_key];
      else if (rawAnswers[f.field_id] !== undefined) answersByKey[f.field_key] = rawAnswers[f.field_id];
      else if (f.default_value) answersByKey[f.field_key] = f.default_value;
    });

    const prepared = [];
    form.fields.forEach(function (f) {
      if (FormService.NON_INPUT_TYPES_.indexOf(f.field_type) !== -1) return;
      const sec = sectionById[f.section_id];

      if (sec && sec.is_repeatable && Array.isArray(rawRepeatSections[sec.section_id])) {
        const rows = rawRepeatSections[sec.section_id];
        const maxR = sec.max_repeats || 10;
        if (rows.length > maxR) {
          throw new Error('VALIDATION: Section "' + sec.title + '" cannot exceed ' + maxR + ' repeat entries.');
        }
        const normalizedItems = [];
        const summaryTexts = [];
        let firstFileId = '';
        let firstFileName = '';

        for (let rIdx = 0; rIdx < rows.length; rIdx++) {
          const rowObj = rows[rIdx] || {};
          const rowScoped = Object.assign({}, answersByKey, rowObj);
          if (!FormService.isFieldVisible_(f, rowScoped)) continue;
          const req = mode === 'SUBMIT' && FormService.isFieldRequired_(f, rowScoped);
          const rawVal = rowObj[f.field_key] !== undefined ? rowObj[f.field_key] : rowObj[f.field_id];
          const res = FormService.validateAndNormalizeValue_(f, rawVal, req, catalogs, formId);
          normalizedItems.push(res.valueJson !== null ? res.valueJson : res.valueText);
          if (res.valueText) summaryTexts.push('#' + (rIdx + 1) + ': ' + res.valueText);
          if (!firstFileId && res.driveFileId) {
            firstFileId = res.driveFileId;
            firstFileName = res.driveFileName;
          }
        }

        if (mode === 'SUBMIT' && rows.length === 0 && f.is_required && FormService.isFieldVisible_(f, answersByKey)) {
          throw new Error('VALIDATION: Section "' + sec.title + '" requires at least one entry for "' + f.label + '".');
        }

        prepared.push({
          field_id: f.field_id,
          field_key: f.field_key,
          value_text: summaryTexts.join(' | '),
          value_json: JSON.stringify(normalizedItems),
          drive_file_id: firstFileId,
          drive_file_name: firstFileName
        });
        return;
      }

      if (!FormService.isFieldVisible_(f, answersByKey)) return;
      const req = mode === 'SUBMIT' && FormService.isFieldRequired_(f, answersByKey);
      const val = answersByKey[f.field_key];
      const normalized = FormService.validateAndNormalizeValue_(f, val, req, catalogs, formId);
      if (FormService.isPresent_(val) || normalized.driveFileId) {
        prepared.push({
          field_id: f.field_id,
          field_key: f.field_key,
          value_text: normalized.valueText,
          value_json: JSON.stringify(normalized.valueJson),
          drive_file_id: normalized.driveFileId,
          drive_file_name: normalized.driveFileName
        });
      }
    });

    const now = new Date().toISOString();
    const subId = targetSub ? String(targetSub.form_submission_id) : ('FSUB-' + Utilities.getUuid().slice(0, 10));
    const nextStatus = mode === 'SUBMIT' ? 'SUBMITTED' : 'DRAFT';
    const submittedAt = mode === 'SUBMIT' ? now : (targetSub && targetSub.submitted_at ? String(targetSub.submitted_at) : '');
    const snapshotJson = JSON.stringify({ version: form.version, sections: form.sections, fields: form.fields });

    if (targetSub) {
      SheetRepository.updateRowByKey('Form_Submissions', 'form_submission_id', subId, {
        status: nextStatus,
        form_version: form.version,
        schema_snapshot_json: snapshotJson,
        submitted_at: submittedAt,
        updated_at: now
      });
    } else {
      SheetRepository.appendRow('Form_Submissions', {
        form_submission_id: subId,
        form_id: formId,
        submitted_by_user_id: caller.user_id,
        college_id: caller.college_id || '',
        status: nextStatus,
        form_version: form.version,
        schema_snapshot_json: snapshotJson,
        submitted_at: submittedAt,
        updated_at: now
      });
    }

    SheetRepository.replaceWhere('Form_Responses', function (row) {
      return String(row.form_submission_id) === String(subId);
    }, prepared.map(function (r) {
      return {
        response_id: 'FRSP-' + Utilities.getUuid().slice(0, 10),
        form_submission_id: subId,
        form_id: formId,
        field_id: r.field_id,
        field_key: r.field_key,
        value_text: r.value_text,
        value_json: r.value_json,
        drive_file_id: r.drive_file_id,
        drive_file_name: r.drive_file_name,
        created_at: now,
        updated_at: now
      };
    }));

    if (mode === 'SUBMIT') {
      if (form.scope_level === 'DISTRICT') {
        AuditNotificationService.writeNotification({
          recipient_role: 'DISTRICT_FOCAL_PERSON',
          college_id: '',
          title: 'Form Response Submitted: ' + form.title,
          message: (caller.full_name || caller.username) + ' submitted response (' + subId + ').',
          category: 'FORM',
          reference_id: subId
        });
      } else if (form.owner_college_id) {
        AuditNotificationService.writeNotification({
          recipient_role: 'COLLEGE_CONTROLLER',
          college_id: form.owner_college_id,
          title: 'Form Response Submitted: ' + form.title,
          message: (caller.full_name || caller.username) + ' submitted response (' + subId + ').',
          category: 'FORM',
          reference_id: subId
        });
      }
    }

    AuditNotificationService.log(caller, mode === 'SUBMIT' ? 'FORM_RESPONSE_SUBMITTED' : 'FORM_RESPONSE_DRAFT_SAVED', 'Form_Submissions', subId, mode + ' response for ' + form.title, { college_id: caller.college_id || '' }, ipHash);

    return {
      is_new: !targetSub,
      submission: {
        form_submission_id: subId,
        form_id: formId,
        submitted_by_user_id: caller.user_id,
        submitted_by_name: caller.full_name,
        submitted_by_username: caller.username,
        submitted_by_role: caller.role,
        college_id: caller.college_id || null,
        status: nextStatus,
        form_version: form.version,
        submitted_at: submittedAt || null,
        updated_at: now
      }
    };
  },

  responses: function (token, payload) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
    const caller = auth.user;
    const p = payload || {};
    const formId = String(p.form_id || '').trim();
    const form = this.hydrateAllForms_(caller).find(function (f) { return f.form_id === formId; });
    if (!form) throw new Error('NOT_FOUND: Form template not found.');
    if (!this.canManage_(form, caller)) throw new Error('FORBIDDEN: Permission denied.');

    const allUsers = SheetRepository.readAll('Users');
    const usersById = {};
    const activeUsers = [];
    allUsers.forEach(function (u) {
      usersById[String(u.user_id)] = u;
      if (SheetRepository.isTrue(u.is_active)) activeUsers.push(u);
    });

    const colsById = {};
    const activeColleges = [];
    SheetRepository.readAll('Colleges').forEach(function (c) {
      colsById[String(c.college_id)] = c;
      if (SheetRepository.isTrue(c.is_active)) activeColleges.push(c);
    });

    const respBySub = {};
    SheetRepository.readAll('Form_Responses')
      .filter(function (r) { return String(r.form_id) === formId; })
      .forEach(function (r) {
        const sid = String(r.form_submission_id);
        if (!respBySub[sid]) respBySub[sid] = {};
        respBySub[sid][String(r.field_key)] = {
          field_id: String(r.field_id),
          field_key: String(r.field_key),
          value_text: String(r.value_text || ''),
          value_json: FormService.safeJson_(r.value_json, r.value_text || ''),
          drive_file_id: r.drive_file_id ? String(r.drive_file_id) : null,
          drive_file_name: r.drive_file_name ? String(r.drive_file_name) : null
        };
      });

    const allSubmissions = SheetRepository.readAll('Form_Submissions')
      .filter(function (s) { return String(s.form_id) === formId; })
      .sort(function (a, b) { return String(b.updated_at || '').localeCompare(String(a.updated_at || '')); })
      .map(function (s) {
        const u = usersById[String(s.submitted_by_user_id)] || {};
        const c = s.college_id ? colsById[String(s.college_id)] : null;
        return {
          form_submission_id: String(s.form_submission_id),
          form_id: formId,
          submitted_by_user_id: String(s.submitted_by_user_id),
          submitted_by_name: String(u.full_name || s.submitted_by_user_id),
          submitted_by_username: String(u.username || ''),
          submitted_by_role: String(u.role || 'TEACHER'),
          college_id: s.college_id ? String(s.college_id) : null,
          college_code: c ? String(c.college_code) : null,
          college_name: c ? String(c.college_name) : null,
          status: String(s.status),
          form_version: Number(s.form_version || 1),
          submitted_at: s.submitted_at ? String(s.submitted_at) : null,
          updated_at: String(s.updated_at),
          answers: respBySub[String(s.form_submission_id)] || {},
          schema_snapshot: FormService.safeJson_(s.schema_snapshot_json, null)
        };
      });

    const targets = this.computeAssignedTargets_(form, activeColleges, activeUsers);
    const submittedOnly = allSubmissions.filter(function (s) { return s.status === 'SUBMITTED'; });
    const draftsOnly = allSubmissions.filter(function (s) { return s.status === 'DRAFT'; });

    const collegeStats = targets.assignedColleges.map(function (col) {
      const colSubs = submittedOnly.filter(function (s) { return s.college_id === String(col.college_id); });
      const colDrafts = draftsOnly.filter(function (s) { return s.college_id === String(col.college_id); });
      return {
        college_id: String(col.college_id),
        college_code: String(col.college_code),
        college_name: String(col.college_name),
        tehsil: String(col.tehsil || ''),
        submitted_count: colSubs.length,
        draft_count: colDrafts.length,
        status: colSubs.length > 0 ? 'SUBMITTED' : (colDrafts.length > 0 ? 'DRAFT' : 'PENDING'),
        last_submitted_at: colSubs[0] ? colSubs[0].submitted_at : null
      };
    });

    const uniqSub = {};
    submittedOnly.forEach(function (s) {
      uniqSub[form.scope_level === 'DISTRICT' ? (s.college_id || s.submitted_by_user_id) : s.submitted_by_user_id] = true;
    });
    const uniqDraft = {};
    draftsOnly.forEach(function (s) {
      const key = form.scope_level === 'DISTRICT' ? (s.college_id || s.submitted_by_user_id) : s.submitted_by_user_id;
      if (!uniqSub[key]) uniqDraft[key] = true;
    });

    const totalAssigned = targets.totalAssigned;
    const totalSubmitted = Object.keys(uniqSub).length;
    const totalDrafts = Object.keys(uniqDraft).length;

    const questionSummaries = form.fields
      .filter(function (f) { return FormService.NON_INPUT_TYPES_.indexOf(f.field_type) === -1; })
      .map(function (f) {
        const items = submittedOnly
          .map(function (s) { return s.answers[f.field_key]; })
          .filter(function (ans) { return ans && FormService.isPresent_(ans.value_json !== undefined ? ans.value_json : ans.value_text); });

        const summary = {
          field_id: f.field_id,
          field_key: f.field_key,
          label: f.label,
          field_type: f.field_type,
          response_count: items.length
        };

        if (FormService.CHOICE_TYPES_.indexOf(f.field_type) !== -1 || f.field_type === 'YES_NO') {
          const counts = {};
          const optionOrder = [];
          const baseOptions = f.field_type === 'YES_NO' ? ['Yes', 'No'] : f.options;
          baseOptions.forEach(function (opt) {
            counts[opt] = 0;
            optionOrder.push(opt);
          });
          items.forEach(function (it) {
            const vals = Array.isArray(it.value_json) ? it.value_json.map(String) : [it.value_text];
            vals.forEach(function (val) {
              if (!val) return;
              if (counts[val] === undefined) {
                counts[val] = 0;
                optionOrder.push(val);
              }
              counts[val] += 1;
            });
          });
          summary.option_counts = optionOrder.map(function (opt) {
            return {
              option: opt,
              count: counts[opt],
              percentage: items.length > 0 ? Number(((counts[opt] / items.length) * 100).toFixed(1)) : 0
            };
          });
        } else if (f.field_type === 'NUMBER') {
          const nums = items
            .map(function (it) { return Number(it.value_json !== undefined && it.value_json !== null ? it.value_json : it.value_text); })
            .filter(function (n) { return isFinite(n); });
          if (nums.length > 0) {
            const sum = nums.reduce(function (a, b) { return a + b; }, 0);
            summary.numeric_stats = {
              min: Math.min.apply(null, nums),
              max: Math.max.apply(null, nums),
              avg: Number((sum / nums.length).toFixed(2)),
              count: nums.length
            };
          }
        } else {
          summary.sample_values = items.slice(0, 5).map(function (it) { return it.value_text; });
        }

        return summary;
      });

    const filterCollegeId = p.college_id ? String(p.college_id).trim() : '';
    const filterUserId = p.user_id ? String(p.user_id).trim() : '';
    const filterStatus = p.status ? String(p.status).trim().toUpperCase() : '';
    const filterDateFrom = p.date_from ? String(p.date_from).trim() : '';
    const filterDateTo = p.date_to ? String(p.date_to).trim() : '';
    const filterSearch = p.search ? String(p.search).trim().toLowerCase() : '';

    const filteredSubmissions = allSubmissions.filter(function (s) {
      if (filterCollegeId && s.college_id !== filterCollegeId) return false;
      if (filterUserId && s.submitted_by_user_id !== filterUserId) return false;
      if (filterStatus && s.status !== filterStatus) return false;
      const cmpDate = String(s.submitted_at || s.updated_at || '').slice(0, 10);
      if (filterDateFrom && cmpDate < filterDateFrom) return false;
      if (filterDateTo && cmpDate > filterDateTo) return false;
      if (filterSearch) {
        const answerTexts = Object.keys(s.answers).map(function (k) { return s.answers[k].value_text; });
        const hay = [
          s.form_submission_id,
          s.submitted_by_name,
          s.submitted_by_username,
          s.college_name || '',
          s.college_code || ''
        ].concat(answerTexts).join(' ').toLowerCase();
        if (hay.indexOf(filterSearch) === -1) return false;
      }
      return true;
    });

    return {
      form: form,
      analytics: {
        total_assigned: totalAssigned,
        total_submitted: totalSubmitted,
        total_drafts: totalDrafts,
        total_pending: Math.max(0, totalAssigned - totalSubmitted),
        submission_percentage: totalAssigned > 0 ? Number(((Math.min(totalSubmitted, totalAssigned) / totalAssigned) * 100).toFixed(1)) : 0,
        college_stats: collegeStats,
        question_summaries: questionSummaries
      },
      submissions: filteredSubmissions
    };
  }
};
