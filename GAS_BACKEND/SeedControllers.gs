/**
 * One-Time Idempotent Seed Script for District Sargodha Colleges & College Controllers.
 *
 * How to run in Google Apps Script (script.google.com):
 * 1. Add this script file (named "SeedControllers") to your Apps Script project and Save.
 * 2. Select "seedSargodhaCollegesAndControllers" from the top function dropdown and click Run.
 * 3. Check the Execution Log for created usernames and initial 4-digit PINs
 *    (each controller's initial PIN is the last 4 digits of their WhatsApp/phone number;
 *     never stored in plain text — only salted + peppered PBKDF2 hashes are written to Users).
 *
 * Note: Duplicate row "Govt.Associate College Bhabbrra" (Nazim Abbas, 923417542384)
 * was deduplicated against "Govt. Associate College, Bhabrra, Sargodha".
 */

const SARGODHA_COLLEGES_AND_CONTROLLERS_SEED = [
  {
    college_code: 'GGC-SHP',
    college_name: 'Govt. Graduate College, Shahpur Sadar, Sargodha',
    tehsil: 'Shahpur',
    gender_type: 'BOYS',
    controller_name: 'Aamir Manzoor',
    username: 'ctrl.ggc.shahpur',
    phone: '+923215209710',
    email: 'aamirmanzoor1722@gmail.com'
  },
  {
    college_code: 'GAC-90SB',
    college_name: 'Govt. Associate College, Chak No. 90/SB, Sargodha',
    tehsil: 'Sargodha',
    gender_type: 'BOYS',
    controller_name: 'Mukhtar Ahmad',
    username: 'ctrl.gac.90sb',
    phone: '+923009606511',
    email: 'prof.mukhtarahmad@gmail.com'
  },
  {
    college_code: 'GACW-36SB',
    college_name: 'Govt. Associate College (W), Chak No. 36/SB, Sargodha',
    tehsil: 'Sargodha',
    gender_type: 'GIRLS',
    controller_name: 'Rabia Fazal',
    username: 'ctrl.gacw.36sb',
    phone: '+923235800632',
    email: 'rabia21st@gmail.com'
  },
  {
    college_code: 'GGCW-CCK',
    college_name: 'Govt. Graduate College (W), Chandni Chowk, Sargodha',
    tehsil: 'Sargodha',
    gender_type: 'GIRLS',
    controller_name: 'Sadiqa Batool Naqvi',
    username: 'ctrl.ggcw.chandni',
    phone: '+923472057272',
    email: 'fazam.naqvi@gmail.com'
  },
  {
    college_code: 'GACW-SLW',
    college_name: 'Govt. Associate College (W), Sillanwali, Sargodha',
    tehsil: 'Sillanwali',
    gender_type: 'GIRLS',
    controller_name: 'Sidra Ayub',
    username: 'ctrl.gacw.sillanwali',
    phone: '+923468636418',
    email: 'saharmirza30@gmail.com'
  },
  {
    college_code: 'GACW-B23A',
    college_name: 'Govt. Associate College (W), Block No. 23/A, Sargodha',
    tehsil: 'Sargodha',
    gender_type: 'GIRLS',
    controller_name: 'Shabana Hayat',
    username: 'ctrl.gacw.block23a',
    phone: '+923006059542',
    email: 'raja.shabanahayat.72@gmail.com'
  },
  {
    college_code: 'GACW-SHP',
    college_name: 'Govt. Associate College (W), Shahpur, Sargodha',
    tehsil: 'Shahpur',
    gender_type: 'GIRLS',
    controller_name: 'Farah Shehzad',
    username: 'ctrl.gacw.shahpur',
    phone: '+923004163407',
    email: 'fshehzad.1611@gmail.com'
  },
  {
    college_code: 'GACW-98NB',
    college_name: 'Govt. Associate College (W), Chak 98/NB, Sargodha',
    tehsil: 'Sargodha',
    gender_type: 'GIRLS',
    controller_name: 'Mamoona Siddiq',
    username: 'ctrl.gacw.98nb',
    phone: '+923347548966',
    email: 'monamaths0@gmail.com'
  },
  {
    college_code: 'GACW-BHR',
    college_name: 'Govt. Associate College (W), Bhera, Sargodha',
    tehsil: 'Bhera',
    gender_type: 'GIRLS',
    controller_name: 'Kaneez Fatima',
    username: 'ctrl.gacw.bhera',
    phone: '+923455208134',
    email: 'kaneezhattar92@gmail.com'
  },
  {
    college_code: 'GAC-BGT',
    college_name: 'Govt. Associate College, Bhagtanwala, Sargodha',
    tehsil: 'Sargodha',
    gender_type: 'BOYS',
    controller_name: 'Sikandar Hayat Nissoana',
    username: 'ctrl.gac.bhagtanwala',
    phone: '+923217960762',
    email: 'maliksh123456789sh@gmail.com'
  },
  {
    college_code: 'GACW-MMD',
    college_name: 'Govt. Associate College (W), Mela Mandi, Sargodha',
    tehsil: 'Sargodha',
    gender_type: 'GIRLS',
    controller_name: 'Yasmeen Akhtar',
    username: 'ctrl.gacw.melamandi',
    phone: '+923477520979',
    email: 'yasmeenakhtar028@gmail.com'
  },
  {
    college_code: 'GAC-BHR',
    college_name: 'Govt. Associate College, Bhera, Sargodha',
    tehsil: 'Bhera',
    gender_type: 'BOYS',
    controller_name: 'Allah Yar Khan',
    username: 'ctrl.gac.bhera',
    phone: '+923476150380',
    email: 'allahyarkhan321@gmail.com'
  },
  {
    college_code: 'GACW-BGT',
    college_name: 'Govt. Associate College (W), Bhagtanwala, Sargodha',
    tehsil: 'Sargodha',
    gender_type: 'GIRLS',
    controller_name: 'Rabia Inam',
    username: 'ctrl.gacw.bhagtanwala',
    phone: '+923315154621',
    email: 'rabiainam18@gmail.com'
  },
  {
    college_code: 'GAC-MNI',
    college_name: 'Govt. Associate College, Miani, Sargodha',
    tehsil: 'Bhera',
    gender_type: 'BOYS',
    controller_name: 'Rana Zahid Ali',
    username: 'ctrl.gac.miani',
    phone: '+923159244344',
    email: 'ranazahid@gmail.com'
  },
  {
    college_code: 'GAC-JHW',
    college_name: 'Govt. Associate College, Jhawarian, Sargodha',
    tehsil: 'Shahpur',
    gender_type: 'BOYS',
    controller_name: 'Zafar Abbas',
    username: 'ctrl.gac.jhawarian',
    phone: '+923086359440',
    email: 'qarizafarabbas11@gmail.com'
  },
  {
    college_code: 'GACC-SHP',
    college_name: 'Govt. Associate College of Commerce, Shahpur Sadar, Sargodha',
    tehsil: 'Shahpur',
    gender_type: 'BOYS',
    controller_name: 'Abdul Rauf',
    username: 'ctrl.gacc.shahpur',
    phone: '+923136816016',
    email: 'abdulraufgcc@gmail.com'
  },
  {
    college_code: 'GGC-BHL',
    college_name: 'Govt. Graduate College, Bhalwal, Sargodha',
    tehsil: 'Bhalwal',
    gender_type: 'BOYS',
    controller_name: 'Dr. Raja M. Jamrez',
    username: 'ctrl.ggc.bhalwal',
    phone: '+923458615717',
    email: 'rajajamrez007@gmail.com'
  },
  {
    college_code: 'GGCW-SHW',
    college_name: 'Govt. Graduate College (W), Sahiwal, Sargodha',
    tehsil: 'Sahiwal',
    gender_type: 'GIRLS',
    controller_name: 'Farhat Batool',
    username: 'ctrl.ggcw.sahiwal',
    phone: '+923039751472',
    email: 'aujfatima95@gmail.com'
  },
  {
    college_code: 'GGCC-SGD',
    college_name: 'Govt. Graduate College of Commerce, Sargodha',
    tehsil: 'Sargodha',
    gender_type: 'BOYS',
    controller_name: 'Muhammad Sabir Shahzad',
    username: 'ctrl.ggcc.sargodha',
    phone: '+923008707592',
    email: 'm2sabirsgd@gmail.com'
  },
  {
    college_code: 'GACW-75SB',
    college_name: 'Govt. Associate College (W), Chak 75/SB, Sargodha',
    tehsil: 'Sargodha',
    gender_type: 'GIRLS',
    controller_name: 'Tahira Bibi',
    username: 'ctrl.gacw.75sb',
    phone: '+923039177388',
    email: 'tahira.ramzan75@gmail.com'
  },
  {
    college_code: 'GGCW-BHL',
    college_name: 'Govt. Graduate College (W), Bhalwal, Sargodha',
    tehsil: 'Bhalwal',
    gender_type: 'GIRLS',
    controller_name: 'Saadia Jamil',
    username: 'ctrl.ggcw.bhalwal',
    phone: '+923216009981',
    email: 'saadiajamil730@gmail.com'
  },
  {
    college_code: 'GGC-SLW',
    college_name: 'Govt. Graduate College, Sillanwali, Sargodha',
    tehsil: 'Sillanwali',
    gender_type: 'BOYS',
    controller_name: 'Dr. Muhammad Saqib',
    username: 'ctrl.ggc.sillanwali',
    phone: '+923458639294',
    email: 'abdulhaadisaqib1@gmail.com'
  },
  {
    college_code: 'GGCW-PHL',
    college_name: 'Govt. Graduate College (W), Phularwan, Sargodha',
    tehsil: 'Bhalwal',
    gender_type: 'GIRLS',
    controller_name: 'Zunaira Nasir',
    username: 'ctrl.ggcw.phularwan',
    phone: '+923216548447',
    email: 'zunairanasir703@gmail.com'
  },
  {
    college_code: 'GACW-KMM',
    college_name: 'Govt. Associate College (W), Kot Momin, Sargodha',
    tehsil: 'Kot Momin',
    gender_type: 'GIRLS',
    controller_name: 'Tayyaba Khanum',
    username: 'ctrl.gacw.kotmomin',
    phone: '+923072903944',
    email: 'fihsakb134@gmail.com'
  },
  {
    college_code: 'GAC-BHB',
    college_name: 'Govt. Associate College, Bhabrra, Sargodha',
    tehsil: 'Kot Momin',
    gender_type: 'BOYS',
    controller_name: 'Nazim Abbas',
    username: 'ctrl.gac.bhabrra',
    phone: '+923417542384',
    email: 'nazimgondal0312@gmail.com'
  },
  {
    college_code: 'GACW-MRI',
    college_name: 'Govt. Associate College (W), Mari, Sargodha',
    tehsil: 'Sargodha',
    gender_type: 'GIRLS',
    controller_name: 'Dr Taslim Akhtar',
    username: 'ctrl.gacw.mari',
    phone: '+923004964174',
    email: 'bintezainab3@gmail.com'
  },
  {
    college_code: 'GACW-FRQ',
    college_name: 'Govt. Associate College (W), Farooqa, Sargodha',
    tehsil: 'Sahiwal',
    gender_type: 'GIRLS',
    controller_name: 'Shanza Akram',
    username: 'ctrl.gacw.farooqa',
    phone: '+923088365891',
    email: 'shanzaakram888@gmail.com'
  },
  {
    college_code: 'GGC-PHL',
    college_name: 'Govt. Graduate College, Phullarwan, Sargodha',
    tehsil: 'Bhalwal',
    gender_type: 'BOYS',
    controller_name: 'Waqas Ahmed',
    username: 'ctrl.ggc.phularwan',
    phone: '+923006698989',
    email: 'waqaslodhi100@gmail.com'
  },
  {
    college_code: 'GGCW-FC',
    college_name: 'Govt. Graduate College (W), Farooq Colony, Sargodha',
    tehsil: 'Sargodha',
    gender_type: 'GIRLS',
    controller_name: 'Arifa Sultana',
    username: 'ctrl.ggcw.farooqcolony',
    phone: '+923046364498',
    email: 'arifasultana4270@gmail.com'
  },
  {
    college_code: 'GACW-MNI',
    college_name: 'Govt. Associate College (W), Miani, Sargodha',
    tehsil: 'Bhera',
    gender_type: 'GIRLS',
    controller_name: 'Aqsa Faiz',
    username: 'ctrl.gacw.miani',
    phone: '+923094313600',
    email: 'aqsa.faiz.45@gmail.com'
  },
  {
    college_code: 'GMMNS-SGD',
    college_name: 'Govt. Mian Muhammad Nawaz Sharif Associate College, Sargodha',
    tehsil: 'Sargodha',
    gender_type: 'BOYS',
    controller_name: 'Dr. Muhammad Riaz',
    username: 'ctrl.mmns.sargodha',
    phone: '+923216020890',
    email: 'mianriaz90@gmail.com'
  },
  {
    college_code: 'GAC-SHW',
    college_name: 'Govt. Associate College, Sahiwal, Sargodha',
    tehsil: 'Sahiwal',
    gender_type: 'BOYS',
    controller_name: 'Muddassar Zhieen Akhtar',
    username: 'ctrl.gac.sahiwal',
    phone: '+923055587653',
    email: 'zaheenakhtar786786@gmail.com'
  },
  {
    college_code: 'GAC-75SB',
    college_name: 'Govt. Associate College, 75/SB, Sargodha',
    tehsil: 'Sargodha',
    gender_type: 'BOYS',
    controller_name: 'Muhammad Shakeel Nawaz',
    username: 'ctrl.gac.75sb',
    phone: '+923157690711',
    email: 'shakeel.uos@gmail.com'
  },
  {
    college_code: 'GAC-KMM',
    college_name: 'Govt. Associate College, Kot Momin, Sargodha',
    tehsil: 'Kot Momin',
    gender_type: 'BOYS',
    controller_name: 'Hafiz Azhar Hussain',
    username: 'ctrl.gac.kotmomin',
    phone: '+923006063506',
    email: 'syedazharsherazi@gmail.com'
  },
  {
    college_code: 'GAC-FRQ',
    college_name: 'Govt. Associate College, Farooqa, Sahiwal, Sargodha',
    tehsil: 'Sahiwal',
    gender_type: 'BOYS',
    controller_name: 'Muhammad Zia Ullah',
    username: 'ctrl.gac.farooqa',
    phone: '+923028704808',
    email: 'zaher.zia111@gmail.com'
  },
  {
    college_code: 'GAMGC-SGD',
    college_name: 'Govt. Ambala Muslim Graduate College Sargodha',
    tehsil: 'Sargodha',
    gender_type: 'BOYS',
    controller_name: 'Gohar Abass',
    username: 'ctrl.ambala.sargodha',
    phone: '+923009609407',
    email: 'goharabbas290@gmail.com'
  }
];

function normalizeSeedCollegeName_(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function seedSargodhaCollegesAndControllers() {
  return SheetRepository.withLock(function () {
    const existingColleges = SheetRepository.readAll('Colleges');
    const existingUsers = SheetRepository.readAll('Users');

    const collegeByCode = {};
    const collegeByNormName = {};
    existingColleges.forEach(function (c) {
      collegeByCode[String(c.college_code).toUpperCase()] = c;
      collegeByNormName[normalizeSeedCollegeName_(c.college_name)] = c;
    });

    const userByUsername = {};
    const controllerByCollegeId = {};
    existingUsers.forEach(function (u) {
      userByUsername[String(u.username).toLowerCase()] = u;
      if (String(u.role) === 'COLLEGE_CONTROLLER' && u.college_id) {
        controllerByCollegeId[String(u.college_id)] = u;
      }
    });

    const now = new Date().toISOString();
    const newColleges = [];
    const newUsers = [];
    const credentialsSummary = [];
    let collegesSkipped = 0;
    let controllersSkipped = 0;

    SARGODHA_COLLEGES_AND_CONTROLLERS_SEED.forEach(function (item) {
      const code = String(item.college_code).trim().toUpperCase();
      const normName = normalizeSeedCollegeName_(item.college_name);
      let college = collegeByCode[code] || collegeByNormName[normName];

      if (!college) {
        college = {
          college_id: 'COL-' + Utilities.getUuid().slice(0, 10),
          college_code: code,
          college_name: item.college_name,
          tehsil: item.tehsil,
          gender_type: item.gender_type,
          sector: 'PUBLIC',
          principal_name: '',
          contact_phone: item.phone,
          email: item.email,
          is_active: 'TRUE',
          created_at: now,
          updated_at: now
        };
        newColleges.push(college);
        collegeByCode[code] = college;
        collegeByNormName[normName] = college;
      } else {
        collegesSkipped += 1;
      }

      const username = String(item.username).trim().toLowerCase();
      const digits = String(item.phone).replace(/\D/g, '');
      const pin4 = digits.slice(-4);
      if (pin4.length !== 4) {
        throw new Error('Invalid phone number for ' + item.controller_name + ': ' + item.phone);
      }

      const existingCtrl = userByUsername[username] || controllerByCollegeId[String(college.college_id)];
      if (!existingCtrl) {
        const userId = 'USR-' + Utilities.getUuid().slice(0, 12);
        const userRecord = {
          user_id: userId,
          username: username,
          password_hash: Security.hashPassword(pin4),
          full_name: item.controller_name,
          email: item.email,
          phone: item.phone,
          role: 'COLLEGE_CONTROLLER',
          college_id: String(college.college_id),
          is_active: 'TRUE',
          must_change_password: 'TRUE',
          failed_attempts: 0,
          locked_until: '',
          last_login_at: '',
          created_by: 'SEED_SCRIPT',
          created_at: now,
          updated_at: now
        };
        newUsers.push(userRecord);
        userByUsername[username] = userRecord;
        controllerByCollegeId[String(college.college_id)] = userRecord;
        credentialsSummary.push({
          college_code: code,
          college_name: item.college_name,
          controller_name: item.controller_name,
          username: username,
          initial_pin: pin4,
          status: 'CREATED'
        });
      } else {
        controllersSkipped += 1;
        credentialsSummary.push({
          college_code: code,
          college_name: item.college_name,
          controller_name: item.controller_name,
          username: String(existingCtrl.username),
          initial_pin: '(existing unchanged)',
          status: 'SKIPPED_EXISTING'
        });
      }
    });

    if (newColleges.length > 0) {
      SheetRepository.appendRows('Colleges', newColleges);
    }
    if (newUsers.length > 0) {
      SheetRepository.appendRows('Users', newUsers);
    }

    AuditNotificationService.log(
      null,
      'BULK_SEED_COLLEGES_CONTROLLERS',
      'Users',
      'SARGODHA_SEED',
      'Seeded ' + newColleges.length + ' colleges and ' + newUsers.length + ' controller accounts',
      {
        collegesCreated: newColleges.length,
        collegesSkipped: collegesSkipped,
        controllersCreated: newUsers.length,
        controllersSkipped: controllersSkipped
      },
      'APPS_SCRIPT_CONSOLE'
    );

    const summary = {
      collegesCreated: newColleges.length,
      collegesSkipped: collegesSkipped,
      controllersCreated: newUsers.length,
      controllersSkipped: controllersSkipped,
      credentials: credentialsSummary
    };
    Logger.log(JSON.stringify(summary, null, 2));
    return summary;
  });
}
