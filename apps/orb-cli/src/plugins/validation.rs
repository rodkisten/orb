//! Specialized validation for the guarded OPP v1 contract.

use serde_json::Value;
use std::io;

fn invalid(path: &str, reason: &str) -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        format!("{path}: {reason}"),
    )
}

fn identifier(value: &str, short: bool) -> bool {
    let bytes = value.as_bytes();

    if short {
        return bytes.len() == 1
            && bytes[0].is_ascii_alphanumeric();
    }

    !bytes.is_empty()
        && bytes[0].is_ascii_alphanumeric()
        && bytes.iter().all(|b| {
            b.is_ascii_alphanumeric()
                || *b == b'-'
                || *b == b'_'
        })
}

fn matches_type(value: &Value, kind: &str) -> bool {
    match kind {
        "object" => value.is_object(),
        "array" => value.is_array(),
        "string" => value.is_string(),
        "boolean" => value.is_boolean(),
        "number" => value.is_number(),
        "null" => value.is_null(),
        "integer" => value.as_i64().is_some()
            || value.as_u64().is_some()
            || value.as_f64().is_some_and(|n| {
                n.is_finite() && n.fract() == 0.0
            }),
        _ => false,
    }
}

fn equal(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(a), Value::Number(b)) => {
            match (a.as_i64(), b.as_i64()) {
                (Some(a), Some(b)) => a == b,
                _ => match (a.as_u64(), b.as_u64()) {
                    (Some(a), Some(b)) => a == b,
                    _ => a.as_f64() == b.as_f64(),
                },
            }
        }
        _ => a == b,
    }
}

fn validate_node(
    root: &Value,
    schema: &Value,
    value: &Value,
    path: &str,
) -> io::Result<()> {
    if let Some(reference) = schema["$ref"].as_str() {
        let pointer = reference.strip_prefix('#')
            .ok_or_else(|| invalid(path, "external reference"))?;

        let target = root.pointer(pointer)
            .ok_or_else(|| invalid(path, "unknown reference"))?;

        validate_node(root, target, value, path)?;
    }

    if let Some(kind) = schema.get("type") {
        let valid = match kind {
            Value::String(kind) => matches_type(value, kind),
            Value::Array(kinds) => kinds.iter().any(|kind| {
                kind.as_str().is_some_and(|kind| {
                    // Preserve jsonschema 0.33 union-type
                    // integer representation semantics.
                    if kind == "integer" {
                        value.as_i64().is_some()
                            || value.as_u64().is_some()
                    } else {
                        matches_type(value, kind)
                    }
                })
            }),
            _ => false,
        };

        if !valid {
            return Err(invalid(path, "invalid type"));
        }
    }

    if let Some(expected) = schema.get("const") {
        if !equal(expected, value) {
            return Err(invalid(path, "invalid constant"));
        }
    }

    if let Some(values) = schema["enum"].as_array() {
        if !values.iter().any(|item| equal(item, value)) {
            return Err(invalid(path, "invalid enum value"));
        }
    }

    if let Some(text) = value.as_str() {
        if let Some(min) = schema["minLength"].as_u64() {
            if text.chars().count() < min as usize {
                return Err(invalid(path, "string too short"));
            }
        }

        if let Some(pattern) = schema["pattern"].as_str() {
            let valid = match pattern {
                "^[a-zA-Z0-9][a-zA-Z0-9_-]*$" => {
                    identifier(text, false)
                }
                "^[a-zA-Z0-9]$" => {
                    identifier(text, true)
                }
                _ => false,
            };

            if !valid {
                return Err(invalid(path, "invalid identifier"));
            }
        }
    }

    if let Some(number) = value.as_f64() {
        if schema["minimum"].as_f64()
            .is_some_and(|min| number < min)
        {
            return Err(invalid(path, "below minimum"));
        }
    }

    if let Some(object) = value.as_object() {
        if let Some(required) = schema["required"].as_array() {
            for key in required {
                let key = key.as_str().unwrap();

                if !object.contains_key(key) {
                    return Err(invalid(path, "missing property"));
                }
            }
        }

        let properties = schema["properties"].as_object();

        for (key, item) in object {
            let property = properties.and_then(|p| p.get(key));

            if let Some(property) = property {
                validate_node(
                    root,
                    property,
                    item,
                    &format!("{path}.{key}"),
                )?;
            } else if schema["additionalProperties"] == false {
                return Err(invalid(path, "unknown property"));
            }
        }
    }

    if let Some(items) = value.as_array() {
        if schema["minItems"].as_u64()
            .is_some_and(|min| items.len() < min as usize)
        {
            return Err(invalid(path, "array too short"));
        }

        if schema["uniqueItems"] == true {
            // All unique arrays in OPP v1 contain strings.
            let mut seen = std::collections::HashSet::new();

            for item in items {
                let text = item.as_str()
                    .ok_or_else(|| invalid(path, "expected string"))?;

                if !seen.insert(text) {
                    return Err(invalid(path, "duplicate item"));
                }
            }
        }

        if let Some(item_schema) = schema.get("items") {
            for (index, item) in items.iter().enumerate() {
                validate_node(
                    root,
                    item_schema,
                    item,
                    &format!("{path}[{index}]"),
                )?;
            }
        }
    }

    for keyword in ["allOf", "anyOf", "oneOf"] {
        if let Some(branches) = schema[keyword].as_array() {
            let count = branches.iter().filter(|branch| {
                validate_node(root, branch, value, path).is_ok()
            }).count();

            let valid = match keyword {
                "allOf" => count == branches.len(),
                "anyOf" => count > 0,
                "oneOf" => count == 1,
                _ => unreachable!(),
            };

            if !valid {
                return Err(invalid(path, keyword));
            }
        }
    }

    if let Some(branch) = schema.get("not") {
        if validate_node(root, branch, value, path).is_ok() {
            return Err(invalid(path, "forbidden combination"));
        }
    }

    if let Some(condition) = schema.get("if") {
        let matched =
            validate_node(root, condition, value, path).is_ok();

        let branch = if matched { "then" } else { "else" };

        if let Some(branch) = schema.get(branch) {
            validate_node(root, branch, value, path)?;
        }
    }

    Ok(())
}

pub fn validate(value: &Value) -> io::Result<()> {
    static SCHEMA: std::sync::OnceLock<Value> =
        std::sync::OnceLock::new();

    let schema = SCHEMA.get_or_init(|| {
        serde_json::from_str(include_str!(
            "../../../../schemas/plugin/v1.json"
        )).expect("guarded OPP v1 schema")
    });

    validate_node(schema, schema, value, "$")
}

#[cfg(test)]
mod differential {
    use super::*;
    use serde_json::json;

    fn compare(
        reference: &jsonschema::Validator,
        value: &Value,
    ) {
        let expected = reference.is_valid(value);
        let actual = validate(value).is_ok();

        assert_eq!(
            actual,
            expected,
            "Validator divergence: {value}"
        );
    }

    fn paths(
        value: &Value,
        path: String,
        output: &mut Vec<String>,
    ) {
        output.push(path.clone());

        match value {
            Value::Object(object) => {
                for (key, child) in object {
                    let key = key.replace('~', "~0")
                        .replace('/', "~1");

                    paths(
                        child,
                        format!("{path}/{key}"),
                        output,
                    );
                }
            }
            Value::Array(items) => {
                for (index, child) in items.iter().enumerate() {
                    paths(
                        child,
                        format!("{path}/{index}"),
                        output,
                    );
                }
            }
            _ => {}
        }
    }

    #[test]
    fn differential_manifest_mutations() {
        let schema: Value = serde_json::from_str(
            include_str!(
                "../../../../schemas/plugin/v1.json"
            )
        ).unwrap();

        let reference =
            jsonschema::validator_for(&schema).unwrap();

        let fixture: Value = serde_json::from_str(
            include_str!(
                "../../../../schemas/plugin/fixtures/rodtui.json"
            )
        ).unwrap();

        let mut specimens = vec![fixture.clone()];

        let mut expanded = fixture;

        expanded["commands"] = json!([
            {
                "name": "choose",
                "aliases": ["pick"],
                "args": [
                    {
                        "name": "theme",
                        "long": "theme",
                        "type": "enum",
                        "values": ["dark", "light"]
                    },
                    {
                        "name": "items",
                        "position": 1,
                        "type": "string",
                        "repeatable": true,
                        "arity": {
                            "min": 0,
                            "max": null
                        }
                    }
                ],
                "commands": [
                    {"name": "nested"}
                ]
            }
        ]);

        specimens.push(expanded);

        let replacements = [
            json!(null),
            json!(true),
            json!(false),
            json!(-1),
            json!(0),
            json!(1),
            json!(1.0),
            json!(1.5),
            json!(9007199254740993_u64),
            json!(""),
            json!("invalid value"),
            json!("a\n"),
            json!("ação"),
            json!([]),
            json!(["duplicate", "duplicate"]),
            json!({}),
            json!({"unknown": true}),
        ];

        let mut count = 0;

        for specimen in specimens {
            assert!(reference.is_valid(&specimen));
            compare(&reference, &specimen);

            let mut pointers = Vec::new();
            paths(&specimen, String::new(), &mut pointers);

            for pointer in pointers {
                for replacement in &replacements {
                    let mut candidate = specimen.clone();

                    *candidate.pointer_mut(&pointer)
                        .unwrap() = replacement.clone();

                    compare(&reference, &candidate);
                    count += 1;
                }

                if specimen.pointer(&pointer)
                    .is_some_and(Value::is_object)
                {
                    let mut candidate = specimen.clone();

                    candidate.pointer_mut(&pointer)
                        .unwrap()
                        .as_object_mut()
                        .unwrap()
                        .insert(
                            "__unexpected".into(),
                            json!(true),
                        );

                    compare(&reference, &candidate);
                    count += 1;

                    let keys: Vec<_> = specimen
                        .pointer(&pointer)
                        .unwrap()
                        .as_object()
                        .unwrap()
                        .keys()
                        .cloned()
                        .collect();

                    for key in keys {
                        let mut candidate = specimen.clone();

                        candidate.pointer_mut(&pointer)
                            .unwrap()
                            .as_object_mut()
                            .unwrap()
                            .remove(&key);

                        compare(&reference, &candidate);
                        count += 1;
                    }
                }
            }
        }

        println!("Differential cases validated: {count}");
    }
}
