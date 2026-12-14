use crate::engine::*;
use std::fs;

fn table_rows(q: &Query) -> Vec<Row> {
    let mut rows = vec![];
    let (report, _) = crate::table::run(q, &Runner::default(), false, |batch| {
        rows.extend(batch);
        true
    })
    .unwrap();
    assert!(report.warning.is_empty(), "{}", report.warning);
    rows
}

#[test]
fn field_and_sheet_matching() {
    let folder = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../examples");
    let mut q = Query {
        root: folder.display().to_string(),
        term: "杭州".into(),
        table: true,
        header: 1,
        ..Default::default()
    };
    let (_, schema) = crate::table::run(&q, &Runner::default(), true, |_| true).unwrap();
    assert_eq!(schema.files, 2);
    assert!(schema.columns.contains(&"城市".into()));
    assert_eq!(schema.sheets, ["订单", "退货"]);
    assert_eq!(table_rows(&q).len(), 5);
    q.column = "城市".into();
    assert_eq!(table_rows(&q).len(), 3);
    q.exact = true;
    assert_eq!(table_rows(&q).len(), 2);
    q.sheet = "订单".into();
    let rows = table_rows(&q);
    assert_eq!(rows.len(), 1);
    let cell = rows[0].cell.as_ref().unwrap();
    assert_eq!(cell.address, "C2");
    assert_eq!(cell.field, "城市");
    assert!(cell.detail.iter().any(|(_, v)| v == "茶具"));
    q.sheet.clear();
    q.root = folder.join("客户.csv").display().to_string();
    q.term = "0001".into();
    q.column = "客户编号,编号".into();
    assert_eq!(table_rows(&q)[0].parts[1], "0001");
}

#[test]
fn csv_encoding_header_and_multiline() {
    let p = std::env::temp_dir().join(format!("{}.csv", uuid::Uuid::new_v4()));
    let (data, _, _) =
        encoding_rs::GB18030.encode("标题;\r\n编号;城市\r\n001;\"深圳\n南山\"\r\n002;南京\r\n");
    fs::write(&p, data).unwrap();
    let q = Query {
        table: true,
        root: p.display().to_string(),
        header: 2,
        column: "城市".into(),
        term: "南山|南京".into(),
        regex: true,
        ..Default::default()
    };
    let rows = table_rows(&q);
    fs::remove_file(&p).unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].parts[1], "南山");
    assert_eq!(rows[1].number, 4);
}

fn run(q: Query) -> Result<Vec<Row>, String> {
    let dir = std::env::temp_dir().join(format!("lightsearch-{}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    let rg = install(&dir).unwrap();
    let root = dir.join("路径 with spaces");
    fs::create_dir_all(root.join("skip")).unwrap();
    fs::write(
        root.join("中文.txt"),
        "前一行\n你好🚲 Test.test\n后一行\ntesting -n\n",
    )
    .unwrap();
    fs::write(root.join("skip/a.txt"), "test\n").unwrap();
    fs::write(root.join(".ignore"), "ignored.md\n").unwrap();
    fs::write(root.join("ignored.md"), "secret").unwrap();
    fs::write(root.join("b.md"), "test\ntest").unwrap();
    let mut rows = vec![];
    let result = search(
        &rg,
        Query {
            root: root.display().to_string(),
            ..q
        },
        &Runner::default(),
        |batch| {
            rows.extend(batch);
            true
        },
    );
    fs::remove_dir_all(&dir).unwrap();
    result.map(|_| rows)
}

#[test]
fn ripgrep_integration() {
    let q = Query {
        term: "test".into(),
        include: "*.txt".into(),
        exclude: "skip/".into(),
        ..Default::default()
    };
    let rows = run(q.clone()).unwrap();
    assert_eq!(rows.len(), 4);
    assert_eq!(rows[1].number, 2);
    assert_eq!(rows[1].parts, ["你好🚲 ", "Test", ".", "test", ""]);
    let hits = |query| run(query).unwrap().iter().filter(|r| r.hit).count();
    assert_eq!(
        hits(Query {
            word: true,
            ..q.clone()
        }),
        1
    );
    assert_eq!(
        hits(Query {
            term: "Test".into(),
            sensitive: true,
            ..q.clone()
        }),
        1
    );
    assert_eq!(
        hits(Query {
            term: "-n".into(),
            ..q.clone()
        }),
        1
    );
    assert_eq!(
        hits(Query {
            term: "^test".into(),
            ..q.clone()
        }),
        0
    );
    assert_eq!(
        hits(Query {
            term: "^test".into(),
            regex: true,
            ..q.clone()
        }),
        1
    );
    assert_eq!(
        hits(Query {
            term: "secret".into(),
            ..Default::default()
        }),
        0
    );
    assert_eq!(
        hits(Query {
            term: "secret".into(),
            ignored: true,
            ..Default::default()
        }),
        1
    );
    assert_eq!(
        hits(Query {
            term: "test".into(),
            ..Default::default()
        }),
        5
    );
    assert!(run(Query {
        term: "[".into(),
        regex: true,
        ..q
    })
    .is_err());
}
