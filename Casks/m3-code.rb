cask "m3-code" do
  version "0.1.90"
  sha256 "903ed20229bc475042bd2895ee6ccd91ff6051a47cf24fcc61d7df524a42735b"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
