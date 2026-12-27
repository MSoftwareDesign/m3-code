cask "m3-code" do
  version "0.1.62"
  sha256 "81b8234dab030130d52ffbab9947dacc9b5e871e8a558ed873bf174207573d10"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
