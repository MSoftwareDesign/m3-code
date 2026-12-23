cask "m3-code" do
  version "0.1.43"
  sha256 "9c9173df9261ed530983a78ce38c8c4c4e4bc9a6bd2527b5cf2d8e61ffe5dbdd"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
