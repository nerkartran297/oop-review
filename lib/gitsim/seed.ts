// Starting state of the sandbox: a small Java project "cloned" from origin with some history.
import { MATE, ME, makeCommit, type State, type Tree } from './repo';

const README = (v: string) => `# OOP Demo

Version: ${v}

Bài tập lớn môn OOP: quản lý sinh viên và điểm.

## Build
javac -d build src/**/*.java
java -cp build Main
`;

const GITIGNORE = `# build output
build/
*.class

# IDE
.idea/
*.iml

# secrets: never commit
.env
*.log
`;

const MAIN_V1 = `public class Main {
    public static void main(String[] args) {
        System.out.println("Hello OOP");
    }
}
`;

const MAIN_V2 = `import model.Student;

public class Main {
    public static void main(String[] args) {
        System.out.println("Hello OOP");
        Student s = new Student("SV001", "An");
        System.out.println(s);
    }
}
`;

// main changes the greeting; feature/grades changes the same line: merging them conflicts on purpose
const MAIN_MAIN = MAIN_V2.replace('"Hello OOP"', '"Student Manager v1.1"');
const MAIN_GRADES = MAIN_V2.replace('"Hello OOP"', '"Hello OOP - Grades"').replace(
  '        System.out.println(s);\n',
  '        System.out.println(s);\n        System.out.println(new service.GradeService().gpa(new double[]{8, 9, 7}));\n'
);

const STUDENT = `package model;

public class Student {
    private String id;
    private String name;

    public Student(String id, String name) {
        this.id = id;
        this.name = name;
    }

    public String getId() { return id; }
    public String getName() { return name; }

    @Override
    public String toString() {
        return id + " - " + name;
    }
}
`;

const COURSE = `package model;

public class Course {
    private String code;
    private int credits;

    public Course(String code, int credits) {
        this.code = code;
        this.credits = credits;
    }

    public int getCredits() { return credits; }
}
`;

const GRADES_1 = `package service;

public class GradeService {
    public double gpa(double[] scores) {
        return 0; // TODO
    }
}
`;

const GRADES_2 = `package service;

public class GradeService {
    public double gpa(double[] scores) {
        if (scores.length == 0) return 0;
        double sum = 0;
        for (double s : scores) sum += s;
        return sum / scores.length;
    }
}
`;

const VALIDATOR = `package util;

public final class Validator {
    private Validator() {}

    public static boolean isStudentId(String id) {
        return id != null && id.matches("SV\\\\d{3}");
    }
}
`;

const STUDENT_TEST = `import model.Student;

public class StudentTest {
    public static void main(String[] args) {
        Student s = new Student("SV001", "An");
        assert s.getName().equals("An");
        System.out.println("StudentTest OK");
    }
}
`;

const NOTES = `# Ghi chú nhóm

- Họp thứ 5 hàng tuần
- Ai sửa file nào thì tạo branch riêng
`;

const ENV = `# file bí mật giả lập: .gitignore đã chặn file này
DB_URL=jdbc:mysql://localhost/oop_demo
DB_PASSWORD=changeme
`;

const CONFIG = `app.name=OOP Demo
app.maxStudents=100
`;

const BASE_TIME = 1764900000; // early Dec 2025, history looks like a past week

export function seed(): State {
  const st: State = {
    v: 1,
    objects: {},
    branches: {},
    upstream: {},
    tracking: {},
    remote: {},
    tags: {},
    head: { branch: 'main' },
    index: {},
    work: {},
    unmerged: [],
    seq: null,
    stash: [],
    reflog: [],
    config: { 'user.name': 'Student', 'user.email': 'student@example.com' },
    clock: BASE_TIME,
    counter: 0,
    teammate: 0,
  };
  let t = BASE_TIME;
  const c = (parents: string[], msg: string, tree: Tree, author = ME) => makeCommit(st, parents, msg, tree, author, (t += 3600 * 5));

  const t1: Tree = { 'README.md': README('1.0'), '.gitignore': GITIGNORE, 'src/Main.java': MAIN_V1 };
  const c1 = c([], 'Initial commit', t1);
  const t2: Tree = { ...t1, 'src/model/Student.java': STUDENT, 'src/Main.java': MAIN_V2 };
  const c2 = c([c1], 'Add Student model', t2);
  const t3: Tree = { ...t2, 'src/model/Course.java': COURSE, 'config.properties': CONFIG };
  const c3 = c([c2], 'Add Course model and config', t3, MATE);

  // feature/grades branches off c3
  const g1 = c([c3], 'Add GradeService skeleton', { ...t3, 'src/service/GradeService.java': GRADES_1 });
  const g2 = c([g1], 'Compute GPA and print it in Main', {
    ...t3,
    'src/service/GradeService.java': GRADES_2,
    'src/Main.java': MAIN_GRADES,
  });

  // main keeps going
  const t4: Tree = { ...t3, 'src/util/Validator.java': VALIDATOR, 'test/StudentTest.java': STUDENT_TEST };
  const c4 = c([c3], 'Add Validator and StudentTest', t4, MATE);
  const t5: Tree = { ...t4, 'src/Main.java': MAIN_MAIN, 'README.md': README('1.1') };
  const c5 = c([c4], 'Bump version to 1.1', t5);

  // a branch that only exists on the server (try: git switch fix/typo)
  const f1 = c([c5], 'Fix typo in README', { ...t5, 'README.md': t5['README.md'].replace('Bài tập lớn', 'Bài tập lớn (BTL)') }, MATE);

  st.branches = { main: c5, 'feature/grades': g2 };
  st.upstream = { main: 'main', 'feature/grades': 'feature/grades' };
  st.remote = { main: c5, 'feature/grades': g2, 'fix/typo': f1 };
  st.tracking = { ...st.remote };
  st.tags = { 'v1.0': c3 };
  st.head = { branch: 'main' };
  st.index = { ...t5 };
  st.work = {
    ...t5,
    'docs/notes.md': NOTES,
    '.env': ENV,
    'build/Main.class': 'CAFEBABE (bytecode giả lập)\n',
  };
  st.reflog = [
    { id: c5, msg: 'clone: from ' + 'origin' },
  ];
  st.clock = t;
  return st;
}

export const SEED_TIPS = { grades: 'feature/grades' };
