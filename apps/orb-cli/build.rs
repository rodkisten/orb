//! Prevent schema changes from silently diverging
//! from the specialized OPP validator.

fn main() {
    const SCHEMA: &str =
        include_str!("../../schemas/plugin/v1.json");

    const VALIDATED: &str =
        include_str!("build/validated-schema.json");

    println!(
        "cargo:rerun-if-changed=../../schemas/plugin/v1.json"
    );

    println!(
        "cargo:rerun-if-changed=build/validated-schema.json"
    );

    assert_eq!(
        SCHEMA,
        VALIDATED,
        "OPP schema changed: update the specialized \
         validator and differential tests before \
         accepting the new contract"
    );
}
