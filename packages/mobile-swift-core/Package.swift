// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "VeloxMobileCore",
    platforms: [
        .iOS(.v17),
        .macOS(.v14),
    ],
    products: [
        .library(
            name: "VeloxMobileCore",
            targets: ["VeloxMobileCore"]
        ),
    ],
    targets: [
        .target(
            name: "VeloxMobileCore"
        ),
        .testTarget(
            name: "VeloxMobileCoreTests",
            dependencies: ["VeloxMobileCore"]
        ),
    ]
)
