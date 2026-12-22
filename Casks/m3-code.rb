cask "m3-code" do
  version "0.1.41"
  sha256 "fb156df5b813f2ae14864f6587185b4ebef7bfcf8ae826541bed945b2dd3d450"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
