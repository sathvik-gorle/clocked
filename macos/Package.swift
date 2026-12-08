// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "Clocked",
    platforms: [.macOS(.v14)],
    products: [
        .executable(name: "Clocked", targets: ["Clocked"]),
    ],
    targets: [
        // Pure logic + REST client. No UI, no AppKit: unit-testable.
        .target(name: "ClockedCore"),
        // The menu bar app.
        .executableTarget(
            name: "Clocked",
            dependencies: ["ClockedCore"],
            linkerSettings: [
                .linkedFramework("Carbon"),
                .linkedFramework("ServiceManagement"),
                .linkedFramework("UserNotifications"),
            ]
        ),
        .testTarget(name: "ClockedCoreTests", dependencies: ["ClockedCore"]),
    ]
)
