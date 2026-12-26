cask "m3-code" do
  version "0.1.54"
  sha256 "2fe6e0a2502bde67d2f55ff7a9175de8d4d90114e9c17c00ae7fb6b746d39334"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
